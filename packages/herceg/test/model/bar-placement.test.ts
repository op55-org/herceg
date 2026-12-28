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

  it.each([false, true])(
    "stand apart and stay visible in either orientation, at pixel ratios 1 and 2 (%s)",
    (horizontal) => {
      const times = time(ids.map((n, i) => Date.UTC(2026, 0, 1) + n * 1000 + i * i));
      for (const [position, ratio, y] of [
        [ids, 2, fields],
        [times, 1, "a"],
      ] as const) {
        const data = table({ id: position, ...values });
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
    },
  );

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

it("keeps neighbors exactly two columns apart, as mapped, in one run", () => {
  const data = table({ x: [2, 2.01, 2.03], y: [1, 2, 3] });
  const { model, scene } = build({
    marks: [bar(data, { x: "x", y: "y" })],
    x: { domain: [0, 4.37] },
    y: { domain: [0, 10] },
  });
  const centers = [2.01, 2.03].map((v) => xScale(model)!.map(v));
  // Two columns of a pixel, though the values' own difference maps past them.
  expect(centers[1]! - centers[0]!).toBe(2);
  expect(apart(scene)).toEqual([]);
});

describe("columns drawn from an index", () => {
  // Another chart may have built a table's min/max index, which columns are
  // then drawn from; a new table's first scene draws them from every row.
  const n = 9000;
  const x = Array.from({ length: n }, (_, i) => 1e6 + i + (i % 3) * 0.2);
  const of = (value: (i: number) => number) => ({ x, v: x.map((_, i) => value(i)) });
  const noise = (i: number) => ((i * 7919) % 211) - 60;
  it.each<[string, Record<string, unknown[]>, object?, Partial<ChartConfig>?]>([
    ["of one sign", of((i) => 5 + ((i * 7919) % 211))],
    [
      "of either sign, by turns and mixed",
      of((i) => (i < 3000 ? 9 + i : i < 6000 ? -i : noise(i))),
    ],
    ["negative, with zeros and ties", of((i) => -(i % 3))],
    ["of -0, 0, and infinities", of((i) => [0, -0, Infinity, -Infinity, 3][i % 5]!)],
    [
      "missing here and there, and for whole columns",
      of((i) => (i % 5 && (i < 2000 || i > 4000) ? noise(i) : Number.NaN)),
    ],
    [
      "at positions shared and far apart",
      { ...of(noise), x: x.map((_, i) => (i < 4000 ? i >> 2 : i < 4010 ? i * 1000 : 4e6 + i)) },
    ],
    ["in series", { ...of(noise), s: x.map((_, i) => `s${((i * 31) % 7) % 3}`) }, { series: "s" }],
    [
      "colored by row",
      { ...of(noise), c: x.map((_, i) => `c${i % 4}`) },
      { color: "c", series: false },
    ],
    ["along y", of(noise), { x: "v", y: "x", orient: "y" }],
    ["over a reversed axis", of(noise), {}, { x: { domain: [5.1e6, 1e6] } }],
    ["over a log axis", of((i) => (i % 9 ? 1 + (i % 100) : -1)), {}, { y: { type: "log" } }],
    [
      "over a reversed log axis, most outside it",
      of((i) => [2, -1, 12][i % 3]!),
      {},
      { y: { type: "log", domain: [10, 1] } },
    ],
    [
      "colored by row, of lengths past what is drawn",
      { ...of((i) => [2, 100, 200][i % 3]!), c: x.map((_, i) => `c${i % 3}`) },
      { color: "c", series: false },
      { y: { domain: [0, 10] } },
    ],
    [
      "colored by row, of tips apart at lengths too near to tell apart",
      {
        ...of((i) => [1.1, 8.731, 8.731000000000002][i % 3]!),
        c: x.map((_, i) => `c${i % 3}`),
      },
      { color: "c", series: false },
      { y: { domain: [1, 10] } },
    ],
    [
      "colored by row, of lengths too near to tell apart",
      { ...of((i) => 0.3 + (i % 3) * 6e-17), c: x.map((_, i) => `c${i % 3}`) },
      { color: "c", series: false },
      { y: { domain: [0, 10] } },
    ],
  ])("as from the rows: bars %s", (_name, columns, bars = {}, config = {}) => {
    const drawn = (scene: Scene) =>
      rects(scene).map((g) => [
        g.key,
        g.fill,
        g.fillOpacity,
        Array.from(g.rects.subarray(0, g.count * 4)),
      ]);
    const chart = (rows: Record<string, unknown[]>, maxRows?: number) => {
      const data = table(rows as { x: number[]; v: number[] }, { ...(maxRows && { maxRows }) });
      const options = { x: "x", y: "v", ...bars } as { x: "x"; y: "v" };
      return { data, ...build({ ...config, marks: [bar(data, options)] }) };
    };
    const { data, model } = chart(columns, n);
    data.minMaxIndex("v");
    const rowByRow = chart(columns).scene;
    expect(columned(rowByRow).length).toBeGreaterThan(0);
    for (let scene = 0; scene < 2; scene++)
      expect(drawn(model.scene(estimateText))).toEqual(drawn(rowByRow));
    // Streaming, the oldest rows dropped, as a chart of the rows left draws.
    const part = (from: number, to: number) =>
      Object.fromEntries(Object.entries(columns).map(([f, v]) => [f, v.slice(from, to)]));
    const later = part(0, 840);
    later.x = later.x!.map((_, i) => Number(columns.x!.at(-1)) + 1 + i * 3);
    data.append(later as { x: number[]; v: number[] });
    const left = Object.fromEntries(
      Object.entries(part(840, n)).map(([f, v]) => [f, [...v, ...later[f]!]]),
    );
    expect(drawn(model.scene(estimateText))).toEqual(drawn(chart(left).scene));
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
});

describe("bar marks sharing positions on a number or time axis", () => {
  const month = (m: number) => Date.UTC(2026, m, 1);
  const months = time([0, 1, 2, 3].map(month));
  const round = (box: Box) => box.along.map((v) => Math.round(v * 1e6) / 1e6);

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
});
