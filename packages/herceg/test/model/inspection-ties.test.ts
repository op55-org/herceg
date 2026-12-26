// Ties along an axis in proportion to the distance. Every reader along an
// axis (the pointer and `inspect`, shared snapping, the keyboard's Up and
// Down, picking a line's observation) measures on screen from the
// pointer's own pixel, walks outward through every point that may tie, and
// ties two distances only where they differ by at most a ten-thousandth of
// the nearer; of ties the earliest is read. 2D keeps 0.001 px.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { placeAt, rowOf } from "../../src/marks/series.ts";
import { orderAt } from "../../src/model/keyboard.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { earliest } from "../../src/model/nearest.ts";
import { Picker } from "../../src/model/pick.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import type { Snap } from "../../src/spec/spec.ts";
import { pickKit } from "../helpers/picker.ts";

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const HOUR = 60 * MINUTE;

function build(config: ChartConfig, width = 1100) {
  // With the compilers of line features (continuity) and coordinates (offsets).
  const model = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    undefined,
    staticCompilers(),
  );
  model.setSize(width, 400, 1);
  model.scene(estimateText);
  return model;
}

const frameOf = (model: ChartModel) => model.inspectorOf("")!.frame;

/** The rows read at pixel `px` along x, halfway down the plot. */
function rowsAt(model: ChartModel, px: number, snap?: Snap) {
  const { plot } = frameOf(model);
  const found = model.inspect(px, plot.y + plot.height / 2, undefined, undefined, snap);
  return found?.points.map((p) => p.row);
}

/** The position the keyboard's Up and Down land on in the first series, at pixel `place` along x. */
function keyed(model: ChartModel, place: number, height = 0) {
  const panel = model.panels()[0]!;
  const [visit] = orderAt(model, panel.key, "x", place, height, { placeAt, rowOf, earliest });
  return visit?.position;
}

const picker = new Picker(pickKit);

/** The row picking names at (x, y), where a line is. */
function picked(model: ChartModel, x: number, y: number) {
  const part = picker.pick(model, { x, y, slop: 4 })?.item.part;
  return part?.kind === "row" ? part.position : undefined;
}

describe("A7's near-tie", () => {
  // Chiller's observations 130 ms apart about 11:32 (study A7), with others
  // a minute either side; the cursor 0.48 ms past their midpoint.
  const T = Date.UTC(2026, 9, 1, 11, 32);
  const chiller = table({
    t: time([T - MINUTE, T - 65, T + 65, T + MINUTE]),
    v: [500, 500, 500, 500],
  });
  const views: [string, [number, number]][] = [
    ["30 minutes", [Date.UTC(2026, 9, 1, 11, 30), Date.UTC(2026, 9, 1, 12)]],
    ["1 second", [T - 500, T + 500]],
    ["1 day", [T - 12 * HOUR, T + 12 * HOUR]],
  ];

  it("reads the nearer observation, at the 30-minute, 1-second, and 1-day views", () => {
    for (const [name, domain] of views)
      for (const snap of ["each", "shared"] as const) {
        const model = build({
          marks: [line(chiller, { x: "t", y: "v" })],
          x: { domain, nice: false },
          y: { domain: [0, 1000] },
          inspection: { mode: "nearest-x", snap, within: { milliseconds: 30 * SECOND } },
        });
        const { x, y } = frameOf(model);
        const at = (ms: number) => x.map(T + ms);
        const read = (ms: number) => rowsAt(model, at(ms));
        // The later is nearer by 0.96 ms of 65 ms: read wherever it is drawn.
        expect(read(0.48), `${name} ${snap}`).toEqual([2]);
        expect(read(-0.48), `${name} ${snap}`).toEqual([1]);
        // The midpoint ties: the earlier. A pointer within 1/20,000 of the
        // distance from it (0.00325 ms) still ties; past that, the nearer.
        expect(read(0), `${name} ${snap}`).toEqual([1]);
        expect(read(0.0029), `${name} ${snap}`).toEqual([1]);
        expect(read(0.0035), `${name} ${snap}`).toEqual([2]);
        // The keyboard's Up and Down, and picking the line, alike.
        expect(keyed(model, at(0.48)), name).toBe(2);
        expect(keyed(model, at(0)), name).toBe(1);
        expect(picked(model, at(0.48), y.map(500)), name).toBe(2);
        expect(picked(model, at(0), y.map(500)), name).toBe(1);
      }
  });

  it("is measured from the pointer's own pixel: a view of 1 ms per 100 px", () => {
    // A value of 2026 has 2.4e-4 ms in its last place, 0.024 px here: what
    // a pointer's value mapped back would carry.
    const t = Array.from({ length: 11 }, (_, k) => T + k);
    const model = build(
      {
        marks: [line(table({ t: time(t), v: t.map(() => 500) }), { x: "t", y: "v" })],
        x: { domain: [T, T + 10], nice: false },
        inspection: { mode: "nearest-x", snap: "each" },
      },
      1100,
    );
    const { x } = frameOf(model);
    expect(x.map(T + 1) - x.map(T)).toBeGreaterThan(90);
    const wrong: string[] = [];
    for (let k = 0; k < 10; k++) {
      const mid = x.map(T + k + 0.5);
      // About 50 px from each, ties within 0.0025 px of the midpoint.
      for (const [dx, row] of [
        [0, k],
        [-0.004, k],
        [0.004, k + 1],
      ] as const)
        if (rowsAt(model, mid + dx)?.[0] !== row) wrong.push(`${k} ${dx}`);
    }
    expect(wrong).toEqual([]);
  });
});

describe("the walk through the tie band", () => {
  it("finds a tie past the points either side: 0, 0.00005, and 2, by every reader", () => {
    // From 1, 0.00005 is nearer than 0 and 2 by a twenty-thousandth: all
    // three tie, and 0 is read.
    const x = [0, 0.00005, 2];
    const config = (data: ChartConfig["marks"], snap: Snap = "each"): ChartConfig => ({
      marks: data,
      x: { domain: [0, 2], nice: false },
      y: { domain: [0, 1000] },
      inspection: { mode: "nearest-x", snap },
    });
    const sorted = table({ x, v: [500, 500, 500] });
    const model = build(config([line(sorted, { x: "x", y: "v" })]));
    const { x: scale, y } = frameOf(model);
    const at = scale.map(1);
    expect(rowsAt(model, at)).toEqual([0]);
    expect(rowsAt(build(config([line(sorted, { x: "x", y: "v" })], "shared")), at)).toEqual([0]);
    expect(keyed(model, at)).toBe(0);
    expect(picked(model, at, y.map(500))).toBe(0);
    // Unsorted rows, by the scan: 0 is row 2.
    const unsorted = table({ x: [2, 0.00005, 0], v: [500, 500, 500] });
    for (const snap of ["each", "shared"] as const) {
      const scanned = build(config([point(unsorted, { x: "x", y: "v" })], snap));
      expect(rowsAt(scanned, at)).toEqual([2]);
    }
    expect(keyed(build(config([point(unsorted, { x: "x", y: "v" })])), at)).toBe(2);
  });
});

describe("shared snapping", () => {
  // Sol's case: from the pointer, A's -0.009 stands 10.0009 px off and its
  // 200 10 px off, which tie; B's value, drawn 100 px left of its place,
  // 9.9995 px off. Of every series' points, the least is B's, and A's 200
  // ties with it and is earlier: A's 200 is read. Reducing each series to
  // its own winner first hands on A's -0.009, which does not tie with B's.
  function offsetSeries(sorted: boolean) {
    const base: ChartConfig = {
      marks: [],
      x: { domain: [-100, 1000], nice: false },
      y: { domain: [0, 1000] },
      legend: false,
      inspection: { mode: "nearest-x" },
    };
    // The frame, laid out as with the series (fixed domains), to place them by pixels.
    const placeholder = line(table({ x: [0], v: [0] }), { x: "x", y: "v" });
    const { x, plot } = frameOf(build({ ...base, marks: [placeholder] }));
    const pointer = plot.x + 300;
    const [early, late] = [x.invert(pointer - 10.0009), x.invert(pointer + 10)];
    const b = x.invert(pointer + 9.9995 + 100);
    const a = sorted
      ? line(table({ x: [early, late], v: [500, 500] }), { x: "x", y: "v", label: "A" })
      : point(table({ x: [late, early], v: [500, 500] }), { x: "x", y: "v", label: "A" });
    const model = build({
      ...base,
      marks: [
        a,
        line(table({ x: [b], v: [600] }), {
          x: { field: "x", offset: -100 },
          y: "v",
          label: "B",
        }),
      ],
    });
    expect(frameOf(model).plot).toEqual(plot);
    const { plot: p } = frameOf(model);
    return { found: model.inspect(pointer, p.y + p.height / 2), late };
  }

  it("is one search over every series' points: an offset series beside a sorted one", () => {
    const { found, late } = offsetSeries(true);
    expect(found?.axis !== "item" && found?.value).toBe(late);
    expect(found?.points.map((p) => [p.label, p.row])).toEqual([["A", 1]]);
  });
});

describe("other axes", () => {
  it("read the nearer across a break, past the band at its seam", () => {
    const data = table({ x: time([5 * SECOND, 95 * SECOND]), v: [500, 500] });
    const model = build({
      marks: [line(data, { x: "x", y: "v" })],
      x: {
        domain: [0, 100 * SECOND],
        nice: false,
        breaks: timeBreaks([{ from: 10 * SECOND, to: 90 * SECOND }]),
      },
      inspection: { mode: "nearest-x", snap: "each" },
    });
    const { x } = frameOf(model);
    const seam = (x.map(5 * SECOND) + x.map(95 * SECOND)) / 2;
    const half = (x.map(95 * SECOND) - x.map(5 * SECOND)) / 2;
    expect(rowsAt(model, seam)).toEqual([0]);
    expect(rowsAt(model, seam + half * 2e-5)).toEqual([0]);
    expect(rowsAt(model, seam + half * 1e-3)).toEqual([1]);
    expect(keyed(model, seam + half * 1e-3)).toBe(1);
  });

  it("read the nearer band's middle, of ties the earlier", () => {
    const data = table({ c: ["a", "b", "c"], v: [1, 2, 3] });
    const model = build({
      marks: [line(data, { x: "c", y: "v" })],
      inspection: { mode: "nearest-x", snap: "each" },
    });
    const { x } = frameOf(model);
    for (const k of [0, 1]) {
      const between = (x.map(k) + x.map(k + 1)) / 2;
      const half = (x.map(k + 1) - x.map(k)) / 2;
      expect(rowsAt(model, between)).toEqual([k]);
      expect(rowsAt(model, between + half * 1e-3)).toEqual([k + 1]);
    }
  });
});

describe("2D", () => {
  it('keeps 0.001 px: in "nearest", a point 0.005 px nearer is read, not the one on top', () => {
    const base: ChartConfig = {
      marks: [],
      x: { domain: [0, 1000], nice: false },
      y: { domain: [0, 1000], nice: false },
      legend: false,
      inspection: { mode: "nearest" },
    };
    const placeholder = point(table({ x: [0], v: [0] }), { x: "x", y: "v" });
    const { x, plot } = frameOf(build({ ...base, marks: [placeholder] }));
    const pointer = plot.x + 400;
    // The nearer after the pointer, the farther before it.
    const near = x.invert(pointer + 100);
    const far = x.invert(pointer - 100.005);
    const model = build({
      ...base,
      marks: [
        point(table({ x: [near], v: [500] }), { x: "x", y: "v", label: "under" }),
        point(table({ x: [far], v: [500] }), { x: "x", y: "v", label: "over" }),
      ],
    });
    const { y } = frameOf(model);
    expect(model.inspect(pointer, y.map(500))?.points.map((p) => p.label)).toEqual(["under"]);
    // Along x, the two distances tie, and the earlier is read.
    expect(model.inspect(pointer, y.map(500), "nearest-x")?.points.map((p) => p.label)).toEqual([
      "over",
    ]);
  });
});
