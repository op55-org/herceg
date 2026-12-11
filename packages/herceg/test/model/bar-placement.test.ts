// Unstacked bars on a number or time axis never cover their neighbors:
// groups stand apart at one width where they fit, and crowded runs stand
// in columns whose lanes show the range of their positions' bars, with
// every consumer of their placement reading the same plan.
import { describe, expect, it, vi } from "vitest";
import { time } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { rowView } from "../../src/data/row-view.ts";
import { type Table, table } from "../../src/data/table.ts";
import { rectPath } from "../../src/draw/rect.ts";
import { estimateText } from "../../src/layout/text.ts";
import { type BarMark, bar } from "../../src/marks/bar.ts";
import * as barColumns from "../../src/marks/bar-columns.ts";
import {
  barWidth,
  type Columns,
  columnOf,
  inColumns,
  laneSpan,
  planColumns,
} from "../../src/marks/bar-columns.ts";
import { rowOf } from "../../src/marks/series.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { Nearest } from "../../src/model/nearest.ts";
import { Picker } from "../../src/model/pick.ts";
import { brushedRows } from "../../src/model/selected-rows.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { LinearScale } from "../../src/scale/scale.ts";
import type { RectGeometry, Scene } from "../../src/scene/scene.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";
import { pickKit, withPicker } from "../helpers/picker.ts";
import { xScale } from "../helpers/scales.ts";
import { setViewport } from "../helpers/views.ts";

checkOmissionParity();

const ids = Array.from({ length: 400 }, (_, i) => 1001 + i);
const fields = ["a", "b", "c"] as const;
const values = {
  a: ids.map((_, i) => 1 + (i % 7)),
  b: ids.map((_, i) => 2 + (i % 5)),
  c: ids.map((_, i) => 3 + (i % 3)),
};
const novi = table({ id: ids, ...values });
const options = { locale: "en-US", timeZone: "UTC", legend: false } as const;

function build(config: ChartConfig, width = 480, height = 300, ratio = 1) {
  const model = new ChartModel({ ...options, ...config }, undefined, staticCompilers());
  model.setSize(width, height, ratio);
  return { model, scene: model.scene(estimateText) };
}

const rects = (scene: Scene) =>
  scene.panels[0]!.marks.filter(
    (g): g is RectGeometry => g.kind === "rect" && (g as RectGeometry).count > 0,
  );
/** Bars standing apart: geometry recording its rows. */
const apart = (scene: Scene) => rects(scene).filter((g) => g.rows !== undefined);
/** Bars in columns: geometry of ranges, which records none. */
const columned = (scene: Scene) => rects(scene).filter((g) => g.rows === undefined);
const span = (g: RectGeometry, i: number, horizontal = false) => {
  const start = g.rects[i * 4 + (horizontal ? 1 : 0)]!;
  const width = g.rects[i * 4 + (horizontal ? 3 : 2)]!;
  return [start, start + width] as const;
};

interface Box {
  key: string;
  along: readonly [number, number];
  across: readonly [number, number];
}

/** SVG's tenth of a pixel, as draw/markup.ts writes a path's numbers. */
const tenth = (value: number) => Math.round(value * 10) / 10;

/** The rectangles drawn, as geometry holds them or (`written`) as SVG writes them: corner, then width and height. */
function boxes(scene: Scene, horizontal = false, written = false): Box[] {
  const out: Box[] = [];
  for (const g of rects(scene))
    for (let i = 0; i < g.count; i++) {
      const box = Array.from(g.rects.subarray(i * 4, i * 4 + 4));
      const [x, y, w, h] = written ? box.map(tenth) : box;
      const [a, b] = horizontal
        ? [
            [y!, y! + h!],
            [x!, x! + w!],
          ]
        : [
            [x!, x! + w!],
            [y!, y! + h!],
          ];
      out.push({ key: g.key, along: a as [number, number], across: b as [number, number] });
    }
  return out;
}

/** No two painted rectangles share any area, and each is at least a CSS and a device pixel thick. */
function apartAndVisible(scene: Scene, horizontal = false, ratio = 1, written = false) {
  const all = boxes(scene, horizontal, written).sort((p, q) => p.along[0] - q.along[0]);
  expect(all.length).toBeGreaterThan(0);
  const eps = 1e-4;
  for (const { along } of all)
    expect(along[1] - along[0]).toBeGreaterThanOrEqual(Math.max(1, 1 / ratio) - eps);
  for (let i = 0; i < all.length; i++) {
    const p = all[i]!;
    for (let j = i + 1; j < all.length && all[j]!.along[0] < p.along[1] - eps; j++) {
      const q = all[j]!;
      const across = Math.min(p.across[1], q.across[1]) - Math.max(p.across[0], q.across[0]);
      expect(across, `${p.key} and ${q.key} at ${p.along[0]}`).toBeLessThanOrEqual(eps);
    }
  }
}

function frameOf(model: ChartModel) {
  return model.drawnMarks()[0]!.frame!;
}

/**
 * Every row is drawn: where its placement puts its bar, the painted
 * rectangles of its series cover its whole length.
 */
function represented(
  model: ChartModel,
  mark: BarMark,
  scene: Scene,
  horizontal = false,
  drawn = 0,
) {
  const { frame, series: all } = model.drawnMarks()[drawn]!;
  const [along, across] = horizontal ? [frame!.y, frame!.x] : [frame!.x, frame!.y];
  const series = all.filter((s) => !frame!.hidden.has(s.key));
  const placement = mark.placement(series, along, frame!);
  const painted = boxes(scene, horizontal);
  let rows = 0;
  for (const s of series) {
    const own = painted.filter((b) => b.key === s.key || b.key.startsWith(`${s.key}|`));
    const [start, end] = mark.range(s, frame!);
    for (let k = start; k < end; k++) {
      const ends = mark.ends(s, rowOf(s, k), along, across);
      if (!ends) continue;
      const { center, tip, root } = ends;
      const from = placement.start(s, center);
      const to = from + placement.thickness(s, center);
      const at = own.filter(
        (b) => Math.abs(b.along[0] - from) < 1e-3 && Math.abs(b.along[1] - to) < 1e-3,
      );
      const [low, high] = [Math.min(tip, root), Math.max(tip, root)];
      // The rectangles at the bar's place, end to end, reach from its root past its tip.
      const covered = at
        .map((b) => b.across)
        .sort((p, q) => p[0] - q[0])
        .reduce((reach, [a, b]) => (a <= reach + 1e-3 ? Math.max(reach, b) : reach), low);
      expect(covered, `${s.key} row ${rowOf(s, k)}`).toBeGreaterThanOrEqual(high - 1e-3);
      rows++;
    }
  }
  return rows;
}

describe("unstacked bars on a number or time axis", () => {
  it("draw Novi's 400 × 3 positions in columns: apart, visible, and every row represented", () => {
    const mark = bar(novi, { x: "id", y: fields }) as BarMark;
    const { model, scene } = build({ marks: [mark] }, 480, 300);
    expect(scene.panels[0]!.plot.width).toBe(438);
    // Three positions to a column, each a pixel lane per field.
    expect(apart(scene)).toHaveLength(0);
    apartAndVisible(scene);
    expect(represented(model, mark, scene)).toBe(1200);
    const lanes = columned(scene).map((g) => g.rects[2]);
    expect(new Set(lanes)).toEqual(new Set([1]));
    expect(model.omissions()[0]!.omissions).toEqual([]);
    for (const s of model.series()) expect(model.factsOf(s)?.count).toBe(400);
    // Each lane shows its column's nearest and farthest tips: values checked against the rows.
    const frame = frameOf(model);
    const placement = mark.placement(model.series(), frame.x, frame);
    const columns = placement.columns!;
    for (const [i, s] of model.series().entries()) {
      const tips = new Map<number, number[]>();
      for (let row = 0; row < 400; row++) {
        const center = frame.x.map(ids[row]!);
        expect(inColumns(columns, center)).toBe(true);
        const column = columnOf(columns, center);
        tips.set(column, [...(tips.get(column) ?? []), frame.y.map(values[fields[i]!][row]!)]);
      }
      const solid = rects(scene).find((g) => g.key === `${s.key}|c0`)!;
      const light = rects(scene).find((g) => g.key === `${s.key}|r0`);
      for (const [column, list] of tips) {
        const left = columns.origin + column * columns.width + i * columns.lane;
        const find = (g: RectGeometry | undefined) =>
          g && Array.from({ length: g.count }, (_, k) => k).find((k) => g.rects[k * 4] === left);
        const k = find(solid)!;
        // Vertical bars rise: the nearest tip is the lowest of them, the farthest the highest.
        expect(solid.rects[k * 4 + 1]).toBeCloseTo(Math.max(...list), 4);
        const top = Math.min(...list);
        const l = find(light);
        if (top === Math.max(...list)) expect(l).toBeUndefined();
        else expect(light!.rects[l! * 4 + 1]).toBeCloseTo(top, 4);
      }
    }
    model.setSize(960, 300, 1);
    const resized = model.scene(estimateText);
    apartAndVisible(resized);
    expect(represented(model, mark, resized)).toBe(1200);
    expect(model.omissions()[0]!.omissions).toEqual([]);
  });

  it("read the row whose position is nearest the pointer, of those in a column reaching it", () => {
    const mark = bar(novi, { x: "id", y: fields }) as BarMark;
    const { model, scene } = build({ marks: [mark] });
    withPicker(model);
    const picker = new Picker(pickKit);
    const frame = frameOf(model);
    const columns = mark.placement(model.series(), frame.x, frame).columns!;
    const table = mark.table as Table;
    for (const [i, s] of model.series().entries()) {
      const light = rects(scene).find((g) => g.key === `${s.key}|r0`)!;
      for (const k of [0, 7, Math.floor(light.count / 2), light.count - 1]) {
        const [x0, y0, w, h] = light.rects.subarray(k * 4, k * 4 + 4);
        // In the light range, some of the column's bars reach the pointer.
        for (const [x, y] of [
          [x0! + 0.1, y0! + h! / 2],
          [x0! + w! - 0.1, y0! + h! * 0.9],
        ] as const) {
          const column = columnOf(columns, x - i * columns.lane);
          const value = frame.y.invert(y);
          let expected = -1;
          let best = Infinity;
          for (let row = 0; row < 400; row++) {
            const center = frame.x.map(ids[row]!);
            if (columnOf(columns, center) !== column) continue;
            if (values[fields[i]!][row]! < value) continue;
            const distance = Math.abs(center - x);
            if (distance < best) [expected, best] = [row, distance];
          }
          expect(expected).toBeGreaterThanOrEqual(0);
          const picked = picker.pick(model, { x, y, slop: 0 });
          expect(picked?.item.part).toMatchObject({ kind: "row", position: expected });
          expect(picked?.item.part).toMatchObject({ series: { series: s } });
          const read = model.inspect(x, y, "nearest")?.points[0];
          expect(read?.key).toBe(s.key);
          expect(read?.row).toBe(expected);
          // A tooltip stands where the row is drawn: in its column's lane.
          const moved = frame.x.map(ids[expected]!) + mark.displace(s, expected, frame)[0];
          expect(moved).toBeCloseTo(x0! + w! / 2, 4);
          expect(mark.maxDisplacement(s, frame)).toBeGreaterThanOrEqual(
            Math.abs(mark.displace(s, expected, frame)[0]),
          );
        }
      }
      // A lasso finds a row at its lane and tip, with only rows drawn there.
      const row = 123;
      const center = frame.x.map(ids[row]!);
      const lane = mark.placement(model.series(), frame.x, frame).start(s, center);
      const tip = frame.y.map(values[fields[i]!][row]!);
      const panel = model.panels()[0]!;
      const selected = brushedRows(
        model,
        table,
        {
          x: null,
          y: null,
          lasso: [
            [lane + 0.4, tip - 0.05],
            [lane + 0.6, tip - 0.05],
            [lane + 0.6, tip + 0.05],
            [lane + 0.4, tip + 0.05],
          ].map(([px, py]) => [panel.x.invert(px!), panel.y.invert(py!)] as const),
        },
        null,
      );
      expect(selected?.kind).toBe("rows");
      if (selected?.kind !== "rows") continue;
      const found = [...selected.rows.positions()];
      expect(found).toContain(row);
      for (const r of found) {
        expect(columnOf(columns, frame.x.map(ids[r]!))).toBe(columnOf(columns, center));
        expect(values[fields[i]!][r]).toBe(values[fields[i]!][row]);
      }
    }
  });

  it("read a highlighted row first of those as near in a lane, as it paints on top", () => {
    const data = table({ id: [0, 0.001, 1, 2], a: [5, 5, 5, 5] });
    const mark = bar(data, { x: "id", y: "a" }) as BarMark;
    const { model } = build({ marks: [mark] });
    const frame = frameOf(model);
    const s = model.series()[0]!;
    const placement = mark.placement([s], frame.x, frame);
    const center = frame.x.map(0.001);
    expect(inColumns(placement.columns!, center)).toBe(true);
    // The pointer in the pair's lane, nearer the second's position than the first's.
    const x = center + 0.01;
    const y = frame.y.map(2);
    const read = (lit?: Uint8Array) => {
      const found = new Nearest();
      mark.nearby([s], x, y, { ...frame, highlighted: lit && (() => lit) }, found);
      return found.best?.position;
    };
    expect(read()).toBe(1);
    expect(read(Uint8Array.of(1, 0, 0, 0))).toBe(0);
    expect(read(Uint8Array.of(0, 1, 0, 0))).toBe(1);
  });

  it.each([false, true])(
    "stand apart and stay visible in either orientation, at pixel ratios 1 and 2 (%s)",
    (horizontal) => {
      for (const position of [
        ids,
        time(ids.map((n, i) => Date.UTC(2026, 0, 1) + n * 1000 + i * i)),
      ]) {
        const data = table({ id: position, ...values });
        for (const ratio of [1, 2]) {
          for (const y of [fields, "a"] as const) {
            const mark = bar(
              data,
              horizontal ? { orient: "y", y: "id", x: y } : { x: "id", y },
            ) as BarMark;
            const { model, scene } = build({ marks: [mark] }, 480, 300, ratio);
            apartAndVisible(scene, horizontal, ratio);
            expect(represented(model, mark, scene, horizontal)).toBe(
              typeof y === "string" ? 400 : 1200,
            );
            expect(model.omissions()[0]!.omissions).toEqual([]);
          }
        }
      }
    },
  );

  it("share their lanes' edges as SVG writes them, at fractional pixel ratios", () => {
    for (const ratio of [0.75, 0.9, 1.2, 1.25, 1.44, 1.5, 2.5]) {
      const mark = bar(novi, { x: "id", y: fields }) as BarMark;
      const { model, scene } = build({ marks: [mark] }, 480, 300, ratio);
      apartAndVisible(scene, false, ratio);
      apartAndVisible(scene, false, ratio, true);
      expect(represented(model, mark, scene)).toBe(1200);
    }
  });

  it("fill unfilled bars' lanes in their outlines' paint, the mark's or a row's", () => {
    const data = table({
      t: Float64Array.from({ length: 1000 }, (_, i) => i),
      v: Float64Array.from({ length: 1000 }, (_, i) => 1 + (i % 5)),
      kind: Array.from({ length: 1000 }, (_, i) => (i % 2 ? "odd" : "even")),
    });
    for (const options of [
      { fillOpacity: 0, encode: { stroke: { value: "#ff0000" } } },
      { fillOpacity: 0, stroke: "#00ff00" },
      { fill: "#ff000000", stroke: "#0000ff", strokeOpacity: 0.5 },
      { fill: "none", stroke: "#ff00ff" },
    ] as const) {
      const { scene } = build({ marks: [bar(data, { x: "t", y: "v", ...options })] });
      const lanes = columned(scene);
      expect(lanes.length).toBeGreaterThan(0);
      for (const g of lanes) {
        expect(g.fillOpacity).toBeGreaterThan(0);
        expect(g.fill).toBe(
          "encode" in options ? "#ff0000" : (options as { stroke: string }).stroke,
        );
      }
    }
  });

  it("keep daily bars wide around a reading a second after another", () => {
    const day = 86_400_000;
    const start = Date.UTC(2026, 0, 1);
    const days = Array.from({ length: 60 }, (_, i) => start + i * day);
    const at = [...days.slice(0, 31), days[30]! + 1000, ...days.slice(31)];
    const data = table({ t: time(at), v: at.map((_, i) => 1 + (i % 4)) });
    const mark = bar(data, { x: "t", y: "v" }) as BarMark;
    const { model, scene } = build({ marks: [mark] });
    const frame = frameOf(model);
    const gap = frame.x.map(days[1]!) - frame.x.map(days[0]!);
    const bars = apart(scene);
    expect(bars).toHaveLength(1);
    // Every bar standing apart is as wide as the daily gap allows, less the second.
    expect(bars[0]!.count).toBe(59);
    for (let i = 0; i < bars[0]!.count; i++)
      expect(bars[0]!.rects[i * 4 + 2]).toBeCloseTo(0.8 * (gap - (gap * 1000) / day), 3);
    // The pair shares a column, one pixel wide, with both rows reachable there.
    expect(new Set(columned(scene).map((g) => g.rects[2]))).toEqual(new Set([1]));
    expect(columned(scene).map((g) => g.count)).toEqual([1, 1]);
    apartAndVisible(scene);
    expect(represented(model, mark, scene)).toBe(61);
  });

  it("stand pair series in lanes by their pairs, as they stand apart", () => {
    const regions = ids.flatMap((id) => [id, id]);
    const data = table({
      id: regions,
      region: regions.map((_, i) => (i % 2 ? "north" : "south")),
      a: regions.map((_, i) => 1 + (i % 5)),
      b: regions.map((_, i) => 2 + (i % 3)),
    });
    for (const position of ["x", "y"] as const) {
      const horizontal = position === "y";
      const mark = bar(
        data,
        horizontal
          ? { orient: "y", y: "id", x: ["a", "b"], series: "region" }
          : { x: "id", y: ["a", "b"], series: "region" },
      ) as BarMark;
      const { model, scene } = build({ marks: [mark] });
      expect(model.series()).toHaveLength(4);
      apartAndVisible(scene, horizontal);
      expect(represented(model, mark, scene, horizontal)).toBe(1600);
      const lanes = columned(scene).map((g) => span(g, 0, horizontal)[0] % 4);
      expect(new Set(lanes).size).toBe(4);
    }
  });

  it("return to standing apart at ordinary widths on zoom, and to the same columns on reset", () => {
    const mark = bar(novi, { x: "id", y: fields }) as BarMark;
    const { model, scene } = build({ marks: [mark], animation: { values: true } }, 480, 300);
    // Ranges in columns name no items to move: they come and go whole.
    for (const g of rects(scene)) expect(g.bars).toBeUndefined();
    const drawn = (scene: Scene) =>
      rects(scene).map((g) => [g.key, Array.from(g.rects.subarray(0, g.count * 4))]);
    const resets: ReturnType<typeof drawn>[] = [];
    // The axis' room may settle on the first zoom: compare resets with each other.
    for (let round = 0; round < 2; round++) {
      setViewport(model, [1100, 1110]);
      const zoomed = model.scene(estimateText);
      expect(columned(zoomed)).toHaveLength(0);
      const gap = xScale(model)!.map(1101) - xScale(model)!.map(1100);
      for (const g of apart(zoomed)) {
        expect(g.rects[2]).toBeCloseTo((Math.min(64, gap * 0.8) / 3) * 0.9, 5);
        // Bars standing apart again name their positions, for value transitions.
        expect(g.bars?.names.length).toBe(g.count);
      }
      apartAndVisible(zoomed);
      setViewport(model, null);
      const reset = model.scene(estimateText);
      expect(apart(reset)).toHaveLength(0);
      apartAndVisible(reset);
      expect(represented(model, mark, reset)).toBe(1200);
      resets.push(drawn(reset));
    }
    expect(resets[1]).toEqual(resets[0]);
  });

  it("export the geometry they draw live", () => {
    const config = { marks: [bar(novi, { x: "id", y: fields })] };
    const { scene } = build(config, 480, 300);
    const svg = renderToSVG({ width: 480, height: 300, ...options, ...config });
    for (const g of rects(scene)) expect(svg).toContain(`d="${rectPath(g)}"`);
  });
});

/** Every group standing apart, and every column used, as [start, end] pixel spans along the axis. */
function footprints(plan: Columns, pixels: readonly number[], groups: number) {
  const apart: [number, number][] = [];
  const used = new Set<number>();
  for (const pixel of pixels) {
    if (inColumns(plan, pixel)) used.add(columnOf(plan, pixel));
    else apart.push([pixel - plan.group / 2, pixel + plan.group / 2]);
  }
  expect(plan.group).toBeGreaterThanOrEqual(2);
  if (apart.length) expect(barWidth(plan.group, groups)).toBeGreaterThanOrEqual(1 - 1e-9);
  // Columns as their lanes paint them, edges rounded to SVG's tenths.
  const columns = [...used].map(
    (c) => [laneSpan(plan, c, 0)[0], laneSpan(plan, c, groups - 1)[1]] as [number, number],
  );
  return [...apart, ...columns].sort((p, q) => p[0] - q[0]);
}

describe("the plan of columns", () => {
  it("keeps groups standing apart off columns as their lanes paint them", () => {
    // The column nominally starts at 8.33…; its lanes paint from 8.3.
    const scale = new LinearScale([0, 10.9], [0, 10.9]);
    const plan = planColumns(Float64Array.of(6.69, 10.79, 10.8), scale, 1, 1.2);
    const spans = footprints(plan, [6.69, 10.79, 10.8], 1);
    for (let i = 1; i < spans.length; i++)
      expect(spans[i]![0]).toBeGreaterThanOrEqual(spans[i - 1]![1] - 1e-9);
  });

  it("keeps groups standing apart off the grid's end columns", () => {
    const scale = new LinearScale([0, 10.9], [0, 10.9]);
    const plan = planColumns(Float64Array.of(8.7, 10.79, 10.8), scale, 1, 1);
    // The pair is drawn in the last whole column, [9, 10]: 8.7's group would reach it.
    expect(inColumns(plan, 8.7)).toBe(true);
    const spans = footprints(plan, [8.7, 10.79, 10.8], 1);
    for (let i = 1; i < spans.length; i++)
      expect(spans[i]![0]).toBeGreaterThanOrEqual(spans[i - 1]![1] - 1e-9);
  });

  it("never lets a group standing apart reach another or a column, at any spacing", () => {
    // A small deterministic generator: clusters of positions at random spacings.
    let seed = 7;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed / 2147483648;
    };
    for (let trial = 0; trial < 400; trial++) {
      const values: number[] = [];
      let at = 0;
      for (let k = 0; k < 40; k++) {
        at += random() < 0.3 ? random() * 0.05 : random() * 6;
        values.push(at);
      }
      const start = 10 + random() * 3;
      const length = 50 + random() * 300;
      const scale = new LinearScale([values[0]! - 1, at + 1], [start, start + length]);
      const groups = 1 + Math.floor(random() * 3);
      const ratio = [1, 1.25, 1.44, 1.5, 2, 3, 0.75, 0.9][trial % 8]!;
      const plan = planColumns(Float64Array.from(values), scale, groups, ratio);
      const pixels = values.map((v) => scale.map(v));
      const spans = footprints(plan, pixels, groups);
      for (let i = 1; i < spans.length; i++)
        expect(spans[i]![0], `trial ${trial}`).toBeGreaterThanOrEqual(spans[i - 1]![1] - 1e-6);
      // Lanes on SVG's tenths, at least a CSS and a device pixel, whole device pixels at whole ratios.
      expect(plan.lane).toBeGreaterThanOrEqual(Math.max(1, 1 / ratio) - 1e-9);
      expect(plan.lane * 10).toBeCloseTo(Math.round(plan.lane * 10), 9);
      if (Number.isInteger(ratio))
        expect(plan.lane * ratio).toBeCloseTo(Math.round(plan.lane * ratio), 9);
      // Lanes side by side share their edges, column after column.
      for (let column = 0; column < Math.min(plan.count, 20); column++)
        for (let slot = 0; slot < groups; slot++) {
          const [from, to] = laneSpan(plan, column, slot);
          expect(to - from).toBeGreaterThanOrEqual(Math.max(1, 1 / ratio) - 1e-9);
          const next =
            slot + 1 < groups ? laneSpan(plan, column, slot + 1) : laneSpan(plan, column + 1, 0);
          expect(next[0]).toBe(to);
        }
    }
  });
});

describe("bars of their own width, stacks, and overlays", () => {
  it("redistributes hidden series, keeps signed stacks in one slot, and preserves overlay and explicit widths", () => {
    const mark = bar(novi, { x: "id", y: fields });
    const { model } = build({ marks: [mark] });
    model.hidden.add(model.series()[1]!.key);
    const hidden = model.scene(estimateText);
    apartAndVisible(hidden);
    expect(new Set(columned(hidden).map((g) => g.key.split("|")[0]))).toHaveProperty("size", 2);
    const signed = table({ id: ids, a: values.a, b: values.b.map((v) => -v), c: values.c });
    // Stacks keep the group's 2 px floor, and may still cover their neighbors.
    const stacked = rects(
      build({ marks: [bar(signed, { x: "id", y: fields, stack: true })] }).scene,
    );
    expect(stacked.map((g) => span(g, 0))).toEqual([
      span(stacked[0]!, 0),
      span(stacked[0]!, 0),
      span(stacked[0]!, 0),
    ]);
    expect(stacked.map((g) => g.rects[2])).toEqual([2, 2, 2]);
    // Series overlaid on purpose share one lane per column.
    const overlay = build({ marks: [bar(signed, { x: "id", y: fields, dodge: false })] }).scene;
    expect(new Set(columned(overlay).map((g) => g.rects[0]! % 1))).toEqual(new Set([0]));
    expect(new Set(columned(overlay).map((g) => g.rects[2]))).toEqual(new Set([1]));
    const explicit = rects(
      build({ marks: [bar(novi, { x: "id", y: fields, width: { px: 0.25 } })] }).scene,
    );
    expect(explicit.map((g) => g.rects[2])).toEqual([0.25, 0.25, 0.25]);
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
      expect(placement.columns).toBeUndefined();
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
});

describe("bar marks sharing positions on a number or time axis", () => {
  const month = (m: number) => Date.UTC(2026, m, 1);
  const months = time([0, 1, 2, 3].map(month));
  const round = (box: Box) => box.along.map((v) => Math.round(v * 1e6) / 1e6);

  it("retain only the distinct positions in a merged buffer", () => {
    const positions = Float64Array.from({ length: 10_000 }, (_, i) => i);
    const union = barColumns.mergedPositions(Array.from({ length: 8 }, () => positions));
    expect(union).toEqual(positions);
    expect(union.buffer.byteLength).toBe(positions.byteLength);
  });

  it("share one union across eight marks, current after appends, updates, views, and visibility", () => {
    const positions = Array.from({ length: 10_000 }, (_, i) => i);
    const data = table({ x: positions, v: positions.map(() => 1) });
    const views = Array.from({ length: 8 }, () => rowView(data));
    const marks = views.map((view) => bar(view, { x: "x", y: "v", dodge: true }));
    const planning = vi.spyOn(barColumns, "planColumns");
    try {
      const { model } = build({ marks });
      const unionOf = (expected: readonly number[]) => {
        const unions = new Set(planning.mock.calls.map(([values]) => values));
        expect(unions.size).toBe(1);
        const [union] = [...unions];
        expect(Array.from(union!)).toEqual(expected);
        expect(union!.buffer.byteLength).toBe(expected.length * Float64Array.BYTES_PER_ELEMENT);
        planning.mockClear();
        return union!;
      };
      const initial = unionOf(positions);
      // A new frame with the same roster and arrays reuses the union too.
      model.setSize(600, 300, 1);
      model.scene(estimateText);
      expect(unionOf(positions)).toBe(initial);

      data.append({ x: [10_000], v: [2] });
      model.scene(estimateText);
      const appended = unionOf([...positions, 10_000]);
      expect(appended).not.toBe(initial);

      data.replace(10_000, { x: [10_001] });
      model.scene(estimateText);
      const updated = unionOf([...positions, 10_001]);
      expect(updated).not.toBe(appended);

      for (const view of views.slice(0, 7)) view.setQuery({ filter: col("x").lt(5) });
      model.scene(estimateText);
      const partlyFiltered = unionOf([...positions, 10_001]);
      expect(partlyFiltered).not.toBe(updated);

      // Removing the last mark removes all positions supplied only by it.
      const hidden = model.drawnMarks()[7]!.series[0]!.key;
      model.hidden.add(hidden);
      model.scene(estimateText);
      const filtered = unionOf([0, 1, 2, 3, 4]);
      expect(filtered).not.toBe(partlyFiltered);

      // Changing a hidden mark's rows must not leak into the visible roster.
      views[7]!.setQuery({ filter: col("x").gt(9997) });
      model.scene(estimateText);
      expect(unionOf([0, 1, 2, 3, 4])).toBe(filtered);

      model.hidden.delete(hidden);
      model.scene(estimateText);
      const shown = unionOf([0, 1, 2, 3, 4, 9998, 9999, 10_001]);
      expect(shown).not.toBe(partlyFiltered);

      views[7]!.setQuery({ filter: col("x").lt(3), sort: [{ field: "x", order: "descending" }] });
      model.scene(estimateText);
      expect(unionOf([0, 1, 2, 3, 4])).not.toBe(shown);
    } finally {
      planning.mockRestore();
      for (const view of views) view.dispose();
    }
  });

  it("picks and inspects the same series and row in a crowded column beside sparse bars", () => {
    const x = [0, 25, 50, 75, 100, 100.1, 100.2, 100.3];
    const data = table({
      x,
      a: x.map(() => 5),
      b: x.map(() => 1),
      c: x.map(() => 10),
    });
    const { model, scene } = build({
      marks: [
        bar(data, { x: "x", y: "a", dodge: true }),
        bar(data, { x: "x", y: ["b", "c"], dodge: true }),
      ],
    });
    expect(apart(scene).length).toBeGreaterThan(0);
    const drawn = model.drawnMarks()[1]!;
    const c = drawn.series[1]!;
    const crowded = columned(scene).find((g) => g.key === `${c.key}|c0`)!;
    const px = crowded.rects[0]! + crowded.rects[2]! / 2;
    const py = drawn.frame!.y.map(5);
    const expected = [4, 5, 6, 7].reduce((best, row) =>
      Math.abs(drawn.frame!.x.map(x[row]!) - px) < Math.abs(drawn.frame!.x.map(x[best]!) - px)
        ? row
        : best,
    );
    const picked = new Picker(pickKit).pick(model, { x: px, y: py, slop: 0 });
    expect(picked?.key).toBe(1);
    expect(picked?.series).toBe(c);
    expect(picked?.item.part).toMatchObject({ kind: "row", position: expected });
    const read = model.inspect(px, py, "nearest")?.points[0];
    expect(read).toMatchObject({ mark: picked!.key, key: picked!.series!.key, row: expected });
  });

  it.each([false, true])(
    "stand side by side where they ask, as one mark of both fields does (horizontal: %s)",
    (horizontal) => {
      const data = table({ x: months, a: [10, 20, 30, 40], b: [30, 40, 50, 60] });
      const of = (y: "a" | "b" | ("a" | "b")[], more: { dodge?: true } = {}) =>
        bar(data, horizontal ? { orient: "y", y: "x", x: y, ...more } : { x: "x", y, ...more });
      const one = boxes(build({ marks: [of(["a", "b"])] }).scene, horizontal);
      const { scene } = build({ marks: [of("a", { dodge: true }), of("b", { dodge: true })] });
      expect(boxes(scene, horizontal).map(round)).toEqual(one.map(round));
      apartAndVisible(scene, horizontal);
      // Marks not asking overlay each other, as before.
      const overlaid = boxes(build({ marks: [of("a"), of("b")] }).scene, horizontal);
      expect(overlaid[4]!.along).toEqual(overlaid[0]!.along);
    },
  );

  it("stand Novi's monthly bars on two y axes side by side, each measured on its own, and export them", () => {
    const days = [month(0), month(1)];
    const x = time(days);
    const left = bar(table({ x, a: [10, 20] }), { x: "x", y: "a", dodge: true });
    const right = bar(table({ x, b: [30, 40] }), { x: "x", y: "b", axis: "right", dodge: true });
    const config = { marks: [left, right] };
    const { model, scene } = build(config);
    apartAndVisible(scene);
    const [a, b] = rects(scene);
    const [first, second] = model.drawnMarks();
    expect(first!.frame!.y).not.toBe(second!.frame!.y);
    for (const i of [0, 1]) {
      // Either side of the month, a's bar left of b's.
      const center = first!.frame!.x.map(days[i]!);
      expect(span(a!, i)[1]).toBeLessThan(span(b!, i)[0]);
      expect((span(a!, i)[0] + span(b!, i)[1]) / 2).toBeCloseTo(center, 4);
      // Each reaches its value on its own axis.
      expect(a!.rects[i * 4 + 1]).toBeCloseTo(first!.frame!.y.map([10, 20][i]!), 4);
      expect(b!.rects[i * 4 + 1]).toBeCloseTo(second!.frame!.y.map([30, 40][i]!), 4);
    }
    const svg = renderToSVG({ width: 480, height: 300, ...options, ...config });
    for (const g of rects(scene)) expect(svg).toContain(`d="${rectPath(g)}"`);
  });

  it("keep a mark's slot empty where it has no position, plan over every mark's positions, and give a hidden mark's share back", () => {
    const day = 86_400_000;
    const a = bar(table({ t: time([0, 1, 2, 3].map((d) => d * day)), v: [1, 2, 3, 4] }), {
      x: "t",
      y: "v",
      dodge: true,
    }) as BarMark;
    const b = bar(table({ t: time([0, 2, 3, 3.25].map((d) => d * day)), w: [1, 2, 3, 4] }), {
      x: "t",
      y: "w",
      dodge: true,
    }) as BarMark;
    const { model, scene } = build({ marks: [a, b] });
    apartAndVisible(scene);
    const [ofA, ofB] = model.drawnMarks();
    const frame = ofA!.frame!;
    // b's quarter day narrows a's bars too: one slot over both marks' positions.
    const slot = Math.min(64, 0.8 * (frame.x.map(3.25 * day) - frame.x.map(3 * day)));
    const placed = a.placement(ofA!.series, frame.x, frame);
    expect(placed.slot).toBeCloseTo(slot, 4);
    expect(b.placement(ofB!.series, frame.x, frame).slot).toBeCloseTo(slot, 4);
    // On day 1, a's bar keeps its place left of the day, beside an empty slot.
    const [bars] = rects(scene);
    const [from, to] = span(bars!, 1);
    expect((from + to) / 2).toBeCloseTo(frame.x.map(day) - slot / 4, 4);
    expect(to - from).toBeCloseTo(barWidth(slot, 2), 4);
    // Hidden, b gives a its share, and its positions with it.
    model.hidden.add(ofB!.series[0]!.key);
    const alone = model.scene(estimateText);
    const after = model.drawnMarks()[0]!.frame!;
    const whole = a.placement(ofA!.series, after.x, after);
    expect(whole.slot).toBeCloseTo(Math.min(64, 0.8 * (after.x.map(day) - after.x.map(0))), 4);
    const [left, right] = span(rects(alone)[0]!, 1);
    expect((left + right) / 2).toBeCloseTo(after.x.map(day), 4);
    expect(right - left).toBeCloseTo(barWidth(whole.slot, 1), 4);
  });

  it.each([false, true])(
    "stand a stack in its share beside another mark's bars (horizontal: %s)",
    (horizontal) => {
      const data = table({ x: months, a: [1, 2, 3, 4], b: [-1, 2, -3, 4], c: [5, 6, 7, 8] });
      const of = (y: "c" | ("a" | "b")[], stack = false) =>
        bar(
          data,
          horizontal
            ? { orient: "y", y: "x", x: y, stack, dodge: true }
            : { x: "x", y, stack, dodge: true },
        );
      const { scene } = build({ marks: [of(["a", "b"], true), of("c")] });
      apartAndVisible(scene, horizontal);
      const [a, b, c] = rects(scene);
      for (const i of [0, 1, 2, 3]) {
        expect(span(b!, i, horizontal)).toEqual(span(a!, i, horizontal));
        expect(span(a!, i, horizontal)[1]).toBeLessThan(span(c!, i, horizontal)[0]);
        expect(span(c!, i, horizontal)[1] - span(c!, i, horizontal)[0]).toBeCloseTo(
          span(a!, i, horizontal)[1] - span(a!, i, horizontal)[0],
          6,
        );
      }
    },
  );

  it.each([false, true])(
    "plan crowded positions in one grid across marks, read and exported as drawn (horizontal: %s)",
    (horizontal) => {
      const of = (y: "a" | ("b" | "c")[]) =>
        bar(
          novi,
          horizontal ? { orient: "y", y: "id", x: y, dodge: true } : { x: "id", y, dodge: true },
        ) as BarMark;
      const a = of("a");
      const bc = of(["b", "c"]);
      const config = { marks: [a, bc] };
      const { model, scene } = build(config);
      expect(apart(scene)).toHaveLength(0);
      apartAndVisible(scene, horizontal);
      expect(represented(model, a, scene, horizontal, 0)).toBe(400);
      expect(represented(model, bc, scene, horizontal, 1)).toBe(800);
      // Each mark has an equal share of a column's lanes, which its fields split.
      const [ofA, ofBC] = model.drawnMarks();
      const frame = ofA!.frame!;
      const along = horizontal ? frame.y : frame.x;
      const placed = a.placement(ofA!.series, along, frame);
      expect(placed.columns!.slots).toBe(4);
      expect(placed.lane(ofA!.series[0]!)).toEqual([0, 2]);
      const split = bc.placement(ofBC!.series, along, frame);
      expect(ofBC!.series.map((s) => split.lane(s))).toEqual([
        [2, 3],
        [3, 4],
      ]);
      // A pointer in a lane reads its mark's series.
      for (const drawn of [ofA!, ofBC!])
        for (const s of drawn.series) {
          const solid = rects(scene).find((g) => g.key.startsWith(`${s.key}|c`))!;
          const k = Math.min(10, solid.count - 1);
          const [x, y, w, h] = solid.rects.subarray(k * 4, k * 4 + 4);
          const read = model.inspect(x! + w! / 2, y! + h! / 2, "nearest")?.points[0];
          expect(read?.key).toBe(s.key);
        }
      const svg = renderToSVG({ width: 480, height: 300, ...options, ...config });
      for (const g of rects(scene)) expect(svg).toContain(`d="${rectPath(g)}"`);
    },
  );
});
