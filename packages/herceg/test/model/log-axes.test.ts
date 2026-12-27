// Bins, cells, and contours on log axes. A cell drawn, hovered, or counted at the wrong
// place looks right, so every reader of it is asked about the same cells.
import { describe, expect, it, vi } from "vitest";
import { binEdges } from "../../src/data/bins.ts";
import type { Expression } from "../../src/data/expression.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { contour } from "../../src/marks/contour.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { heatmapUpdates } from "../../src/marks/heatmap-updates.ts";
import { histogram } from "../../src/marks/histogram.ts";
import type { Mark, MarkKey } from "../../src/marks/mark.ts";
import { facet } from "../../src/model/facet.ts";
import { itemResolver } from "../../src/model/items.ts";
import type { ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { provenanceOf } from "../../src/model/provenance.ts";
import { clickedRows, rowsMeeting } from "../../src/model/selected-rows.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { RasterGeometry } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";
import { positionOf, readKeys } from "../helpers/keyboard.ts";
import { withPicker } from "../helpers/picker.ts";
import { setViewport } from "../helpers/views.ts";

const build = building(600, 400);

// Row by row, over three decades of each: two rows no log axis places, one
// far out along the other axis, and values on the edges.
const data = table({
  x: [0, -5, 1, 2, 9.9, 10, 40, 99, 100, 700, 1000, 5e6],
  y: [5, 5, 1, 20, 1, 10, 10, 99, 100, 100, 1000, 0],
  count: [1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1],
});

// Cells at values a decade apart, and between edges a decade apart, given in no order.
const grid = table({
  x: [100, 1, 10, 1, 0, 100],
  y: [10, 10, 1, 1, 10, 1],
  from: [100, 1, 10, 1, 0, 100],
  to: [1000, 10, 100, 10, 1, 1000],
  color: [1, 2, 3, 4, 900, 5],
});

/**
 * A cell: its edges along x (and y), its rows, counted by hand (a contour
 * band, of a field, has none), and what tooltips say of it, a heatmap's
 * value last; the first in reading order first.
 */
type Cell = {
  x: [number, number];
  y?: [number, number] | undefined;
  rows?: number[];
  read: string;
};

const bin = (rows: number[], x: [number, number], y?: [number, number]): Cell => {
  const label = `x ${x.join(" – ")}${y ? `, y ${y.join(" – ")}` : ""}`;
  return { x, y, rows, read: `${label}: ${rows.length}`.replaceAll("1000", "1,000") };
};

const COLUMNS: Cell[] = [
  bin([2, 3, 4], [1, 10]),
  bin([5, 6, 7], [10, 100]),
  bin([8, 9, 10], [100, 1000]),
];

const SQUARES: Cell[] = [
  bin([8, 9, 10], [100, 1000], [100, 1000]),
  bin([3], [1, 10], [10, 100]),
  bin([2, 4], [1, 10], [1, 10]),
  bin([5, 6, 7], [10, 100], [10, 100]),
];

const ROOT = Math.sqrt(10);
/** Cells at 1, 10, and 100 reach halfway to each other on the axis, the ends as far out. */
const around = (value: number): [number, number] => [value / ROOT, value * ROOT];
const AT_VALUES: Cell[] = [
  { x: around(1), y: around(10), rows: [1], read: "10: 2" },
  { x: around(100), y: around(10), rows: [0], read: "10: 1" },
  { x: around(1), y: around(1), rows: [3], read: "1: 4" },
  { x: around(10), y: around(1), rows: [2], read: "1: 3" },
  { x: around(100), y: around(1), rows: [5], read: "1: 5" },
];
const BETWEEN: Cell[] = AT_VALUES.map((cell, k) => {
  const x = ([1, 100, 1, 10, 100] as const)[k]!;
  const label = `from ${x} – ${x * 10}, y ${cell.read}`.replace("1000", "1,000");
  return { ...cell, x: [x, x * 10], read: label };
});

// Even on a linear axis, and not on this one; and a lone y, whose cell is a decade either way.
const even = table({ from: [1, 2, 3], to: [2, 3, 4], y: [5, 5, 5], color: [1, 2, 3] });
const UNEVEN: Cell[] = [1, 2, 3].map((from, row) => ({
  x: [from, from + 1],
  y: [0.5, 50],
  rows: [row],
  read: `from ${from} – ${from + 1}, y 5: ${from}`,
}));

// A field that rises 10 a decade along x, whatever the y: its value at 10 ** 0.5 is 5.
const field = table({
  x: [0, 1, 10, 100, 0, 1, 10, 100],
  y: [1, 1, 1, 1, 10, 10, 10, 10],
  z: [900, 0, 10, 20, 900, 0, 10, 20],
});
const BANDS: Cell[] = [
  { x: [1, ROOT], y: [1, 10], read: "z: 0 – 5" },
  { x: [ROOT, 10 * ROOT], y: [1, 10], read: "z: 5 – 15" },
  { x: [10 * ROOT, 100], y: [1, 10], read: "z: 15 – 20" },
];

const LOG = { type: "log" } as const;
const SHADES = ["#000000", "#ffffff"];
const given = [-100, 0, 1, 10, 100, 1000];
const cases: [name: string, config: ChartConfig, cells: Cell[]][] = [
  ["a histogram along x", { marks: [histogram(data, { x: "x", bins: given })], x: LOG }, COLUMNS],
  [
    "a histogram of x and y",
    { marks: [histogram(data, { x: "x", y: "y", bins: 3, colors: SHADES })], x: LOG, y: LOG },
    SQUARES,
  ],
  [
    "a heatmap at values",
    {
      marks: [heatmap(grid, { x: "x", y: "y", color: "color", colors: SHADES })],
      x: LOG,
      y: LOG,
    },
    AT_VALUES,
  ],
  [
    "a heatmap between edges, with gaps",
    {
      marks: [
        heatmap(grid, { x1: "from", x2: "to", y: "y", color: "color", colors: SHADES, gap: 2 }),
      ],
      x: LOG,
      y: LOG,
    },
    BETWEEN,
  ],
  [
    "a heatmap between edges a unit apart",
    {
      marks: [heatmap(even, { x1: "from", x2: "to", y: "y", color: "color", colors: SHADES })],
      x: LOG,
      y: LOG,
    },
    UNEVEN,
  ],
  [
    "contour bands",
    {
      marks: [
        contour(field, {
          x: "x",
          y: "y",
          color: "z",
          variant: "bands",
          thresholds: [0, 5, 15, 20],
        }),
      ],
      x: LOG,
      y: LOG,
    },
    BANDS,
  ],
];

const said = (inspection: { points: readonly { label: string; text: string }[] } | undefined) =>
  inspection?.points.map((point) => `${point.label}: ${point.text}`);

describe("on log axes", () => {
  for (const [name, config, cells] of cases)
    it(`draw, name, and count the same cells: ${name}`, () => {
      const { model } = build({ ...config, legend: false });
      withPicker(model);
      const mark = config.marks[0] as unknown as Mark;
      const [panel] = model.panels();
      const { plot } = panel!;
      const raster = model
        .drawnMarks()[0]!
        .geometry.find((g): g is RasterGeometry => g.kind === "raster");
      /** Where a value is on a log axis, worked out from its domain alone. */
      const along = (axis: "x" | "y", value: number) => {
        const [lo, hi] = panel![axis].domain.map(Math.log10) as [number, number];
        const share = (Math.log10(value) - lo) / (hi - lo);
        return axis === "x" ? plot.x + share * plot.width : plot.y + (1 - share) * plot.height;
      };
      const exported = renderToSVG(
        { ...config, legend: false, locale: "en-US", timeZone: "UTC", width: 600, height: 400 },
        { report: "items", tooltip: "title" },
      );
      const titles = [...exported.output.matchAll(/<title>([^<]*)/g)].map(([, title]) => title!);
      expect(titles).toHaveLength(cells.length);
      expect(exported.items).toHaveLength(cells.length);
      const painted: { value: number; level: number }[] = [];
      for (const cell of cells) {
        const text = cell.read;
        const [x0, x1] = cell.x.map((v) => along("x", v)) as [number, number];
        // Bars stand on zero, as high as they count.
        const [y1, y0] = (cell.y?.map((v) => along("y", v)) ??
          [0, cell.rows!.length].map((v) => panel!.y.map(v))) as [number, number];
        const [cx, cy] = [(x0 + x1) / 2, (y0 + y1) / 2];
        const { item } = model.picker!(cx, cy, () => true)!;
        const { part } = item;
        if (part.kind !== "group") throw new Error("expected an aggregate's item");
        const { series, position } = part.point!;
        expect(said(positionOf(model, series.key, position))).toEqual([text]);
        const listed = exported.items.find(({ key }) => key === part.key)!;
        // The gap between bars or cells aside.
        for (const box of [item.box!, listed.box])
          for (const [got, wanted] of [
            [box.x, x0],
            [box.x + box.width, x1],
            [box.y, y0],
            [box.y + box.height, y1],
          ] as const)
            expect(Math.abs(got - wanted), text).toBeLessThanOrEqual(1.01);
        // Two pixels between neighbors, half of them each one's.
        if (cells === BETWEEN) expect(listed.box.x - x0, text).toBeCloseTo(1, 3);
        // By its ends, and where even edges would put a neighbor.
        for (const [p, q] of [
          [0.03, 0.97],
          [0.6, 0.5],
          [0.97, 0.03],
        ] as const) {
          const [px, py] = [x0 + p * (x1 - x0), y0 + q * (y1 - y0)];
          expect(said(model.inspect(px, py))).toEqual([text]);
          const clicked = clickedRows(model, new Set([mark.table!]), px, py);
          expect(clicked && Array.from(clicked.rows), text).toEqual(cell.rows);
        }
        if (raster) {
          const pixel = (px: number) => {
            const column = Math.floor(((px - raster.x) / raster.width) * raster.columns);
            const row = Math.floor(((cy - raster.y) / raster.height) * raster.rows);
            return Array.from(
              raster.pixels.subarray((row * raster.columns + column) * 4).slice(0, 4),
            );
          };
          const [level, , , alpha] = pixel(cx) as [number, number, number, number];
          expect(alpha, text).toBe(255);
          painted.push({ value: Number(text.split(": ").at(-1)), level });
        }
        expect(titles.filter((title) => title.includes(text))).toHaveLength(1);
        // What the item's key says of its rows, for selections and provenance;
        // no condition says those of a heatmap's cells between edges.
        const { condition } = provenanceOf(model, mark, part.key, panel!.key);
        if (cells === BETWEEN || cells === UNEVEN || cells === BANDS) expect(condition).toBeNull();
        else {
          const found = itemResolver([{ mark, key: 0 as MarkKey }]).rowsOf(part.key, mark.table!);
          expect(rowsMeeting(condition as Expression, mark.table!), text).toEqual(cell.rows);
          expect(Array.from(found), text).toEqual(cell.rows);
        }
      }
      // From black to white, each cell in the shade of its own value.
      for (const a of painted)
        for (const b of painted)
          expect(Math.sign(a.level - b.level)).toBe(Math.sign(a.value - b.value));
      expect(readKeys(model, ["ArrowRight"])[0]).toContain(cells[0]!.read);
    });

  it("count about as many bins as asked for, each as wide as the others, with every power of ten an edge where there is a bin to a decade", () => {
    for (const [min, max, asked, got] of [
      [1, 100_000, 10, 10],
      [1, 100_000, 25, 25],
      [3.7, 88_123, 12, 14],
      [100, 300, 9, 10],
      [997, 1003, 10, 8],
      [1.5849, 40, 8, 9],
      [1e-300, 1e300, 12, 12],
      [1000, 1000 + 2 ** -40, 4, 4],
      [1, 1, 10, 1],
      [10, 10, 10, 1],
      [20, 20, 10, 1],
      [1, 1e9, 1000, 900],
    ] as const) {
      // A column of times bins like any other there.
      const calendar = () => [0, max];
      const edges = binEdges(asked, { min, max, finite: 2 }, 0, calendar, Number.MIN_VALUE);
      const of = `${min} to ${max} in ${asked}`;
      expect(edges.length - 1, of).toBe(got);
      expect(edges[0]! > 0 && edges[0]! <= min && edges.at(-1)! >= max, of).toBe(true);
      expect(edges[1]! > min && edges.at(-2)! < max, of).toBe(true);
      // A lone value, a decade either way, as an axis shows it.
      if (min === max) expect(Array.from(edges), of).toEqual([min / 10, min * 10]);
      // Too close for doubles to tell equal ratios apart.
      const decades = Math.log10(max) - Math.log10(min);
      if (decades < 1e-9) continue;
      const widths = Array.from(
        edges.subarray(1),
        (to, i) => Math.log10(to) - Math.log10(edges[i]!),
      );
      const mean = widths.reduce((sum, width) => sum + width, 0) / got;
      for (const width of widths) expect(Math.abs(width / mean - 1), of).toBeLessThan(0.005);
      if (got < decades) continue;
      for (let ten = Math.ceil(Math.log10(min)); 10 ** ten <= max; ten++)
        expect(Array.from(edges), of).toContain(10 ** ten);
    }
  });

  it("leave out rows at or below zero once, along both axes, whatever else they lack", () => {
    const rows = table({
      x: [Number.NaN, 0, -1, 0, 2, 5e6, 3, 30],
      y: [1, 1, 0, Number.NaN, 0, 0, 3, 30],
      w: [1, Number.NaN, 1, 1, 1, 1, Number.NaN, 1],
    });
    const omitted = (options: { y?: "y"; bins?: { step: number } }) => {
      const mark = histogram(rows, { x: "x", weight: "w", ...options });
      const { model } = build({
        marks: [mark],
        x: LOG,
        y: { type: "y" in options ? "log" : "linear" },
      });
      const { x } = model.panels()[0]!;
      const counts = model.omissions()[0]!.omissions.map((o) => [o.reason, o.field, o.count]);
      return { counts, domain: x.domain, text: model.omissionText().join() };
    };
    const both = omitted({ y: "y" });
    expect(both.counts).toEqual([
      ["missing-value", "x", 1],
      ["missing-value", "y", 1],
      ["missing-value", "w", 1],
      ["non-positive-log", "x", 2],
      ["non-positive-log", "y", 2],
    ]);
    // The row far out along x, whose y has no place, widens nothing.
    expect(both.domain).toEqual([1, 100]);
    expect(both.text).toContain("2 rows with x at or below zero on a log scale");
    // Bins of a width begin at the first edge above zero.
    const one = omitted({ bins: { step: 10 } });
    expect(one.counts).toEqual([
      ["missing-value", "x", 1],
      ["non-positive-log", "x", 5],
    ]);
    expect(one.text).toContain(
      "5 rows with x, or its bin's start, at or below zero on a log scale",
    );
  });

  it("leave out rows no bin given counts before choosing the others' bins", () => {
    // A bin from zero holds 10 too where it is the last; a step goes on from there.
    for (const [bins, left] of [
      [[0, 10], 2],
      [{ step: 10 }, 1],
    ] as const) {
      const rows = table({ x: [1, 10], y: [1, 1] });
      for (const mark of [
        histogram(rows, { x: "x", bins }),
        histogram(rows, { x: "x", y: "y", bins: { x: bins } }),
      ]) {
        const { model } = build({ marks: [mark], x: LOG });
        expect(model.omissions()[0]!.omissions[0]!.count).toBe(left);
        expect(model.series()[0]!.length).toBe(2 - left);
      }
    }
    // A row under x's first edge does not stretch y.
    const far = table({ x: [1, 20, 40], y: [1e9, 10, 100] });
    for (const x of [[0, 10, 50], { step: 10 }]) {
      const mark = histogram(far, { x: "x", y: "y", bins: { x } });
      expect(build({ marks: [mark], x: LOG }).model.panels()[0]!.y.domain).toEqual([0, 100]);
    }
    // Nor does one under y's widen x's step, which would take the others with it.
    const wide = table({ x: [1, 10, 20, 100_000], y: [12, 13, 14, 1] });
    for (const x of [{ step: 1, start: 0 }, { step: 1 }]) {
      const mark = histogram(wide, { x: "x", y: "y", bins: { x, y: [0, 10, 20] } });
      const { model } = build({ marks: [mark], x: LOG, y: LOG });
      expect(Array.from(model.series()[0]!.values)).toEqual([1, 1, 1]);
      expect(model.omissions()[0]!.omissions).toMatchObject([{ field: "y", count: 1 }]);
    }
  });

  it("say a bin's rows as the chart asked counts them, and by its key alone, only where every chart agrees", () => {
    const rows = table({ x: [0, 1, 2, 5, 10, 15, 20] });
    const conditions = (cumulative: boolean) => {
      const drawn = histogram(rows, { x: "x", bins: [0, 1, 10, 20], cumulative });
      const mark = drawn as unknown as Mark;
      const read = ({ model }: { model: ChartModel }) => {
        const { x, y } = model.panels()[0]!;
        const { part } = withPicker(model).picker!(x.map(15), y.map(1), () => true)!.item;
        const key = part.kind === "group" ? part.key : "";
        const { condition } = provenanceOf(model, mark, key, "");
        const named = itemResolver([{ mark, key: 0 as MarkKey }]).rowsOf(key, mark.table!);
        return [condition && rowsMeeting(condition, mark.table!), Array.from(named)];
      };
      const linear = build({ marks: [drawn] });
      const alone = read(linear);
      const log = build({ marks: [drawn], x: LOG });
      return [alone, read(linear), read(log), read(linear)];
    };
    // On a log axis bars add up from 1 and not 0, under the same keys.
    const [all, above] = [
      [0, 1, 2, 3, 4, 5, 6],
      [1, 2, 3, 4, 5, 6],
    ];
    expect(conditions(true)).toEqual([
      [all, all],
      [all, []],
      [above, []],
      [all, []],
    ]);
    // What following selections is said to keep: of the rows now, not of a chart of earlier ones.
    const live = table({ x: [1, 1000] });
    const kept = (mark: Mark) => mark.selectionIndexes!();
    const drawn = histogram(live, { x: "x", bins: { step: 1 } });
    build({ marks: [drawn] });
    live.replace(0, { x: [1, 2] });
    const fresh = histogram(live, { x: "x", bins: { step: 1 } });
    for (const mark of [drawn, fresh]) build({ marks: [mark], x: LOG });
    expect(kept(drawn as unknown as Mark)).toBe(kept(fresh as unknown as Mark));
    expect(conditions(false)).toEqual(
      Array(4).fill([
        [4, 5, 6],
        [4, 5, 6],
      ]),
    );
  });

  it("take each subplot's or facet's own axis, and for a mark in every subplot, one they agree on", () => {
    const values = table({
      v: [0, 1, 5, 50, 100],
      w: [1, 1, 10, 1, 10],
      g: ["p", "p", "p", "q", "q"],
    });
    const x = "v";
    const every = [
      histogram(values, { x, bins: 2, panel: "*" }),
      histogram(values, { x, y: "w", bins: 2, panel: "*" }),
      heatmap(values, { x, y: "w", color: "w", panel: "*" }),
      contour(field, { x: "x", y: "y", color: "z", panel: "*" }),
    ];
    const list = (a: object, b: object) =>
      panels([
        { id: "a", ...a },
        { id: "b", ...b },
      ]);
    const linear = { x: { type: "linear" as const } };
    for (const mark of every) {
      const message = (log: string, other: string) =>
        `${mark.spec.type} panel: "*" places its rows once for every panel, but the x axis is log in panel "${log}" and not in "${other}"; give each panel a mark of its own, or the same x type to both`;
      // Its own type, or the chart's.
      expect(() => build({ marks: [mark], panels: list({ x: LOG }, {}) })).toThrow(
        message("a", "b"),
      );
      expect(() => build({ marks: [mark], x: LOG, panels: list(linear, {}) })).toThrow(
        message("b", "a"),
      );
      for (const config of [
        { x: LOG, panels: list({}, {}) },
        // Every subplot alike, though the chart itself says nothing.
        { panels: list({ x: LOG }, { x: LOG }) },
      ]) {
        const { model } = build({ marks: [mark], ...config });
        expect(model.panels().map((panel) => panel.x.type)).toEqual(["log", "log"]);
        // Both draw the same rows, left out once.
        const [left] = model.omissions()[0]!.omissions;
        expect(left).toMatchObject({
          reason: "non-positive-log",
          count: mark === every[3] ? 2 : 1,
        });
      }
    }
    // Lengths along the axis they disagree on place nothing before it.
    const bars = histogram(values, { x, bins: 2, panel: "*" });
    expect(() => build({ marks: [bars], panels: list({ y: LOG }, {}) })).not.toThrow();
    const each = build({
      marks: ["a", "b"].map((panel) => histogram(values, { x, bins: 2, panel })),
      x: LOG,
      panels: list({}, linear),
    });
    const faceted = build({
      marks: [histogram(values, { x, bins: 2 })],
      facet: facet("g"),
      x: { type: "log", scope: "panel" },
    });
    const domains = ({ model }: { model: ChartModel }) => model.panels().map(({ x }) => x.domain);
    expect(domains(each)).toEqual([
      [1, 100],
      [0, 100],
    ]);
    expect(domains(faceted)[1]).toEqual([39.81, 100]);
  });

  it("paint and find one boundary between cells whose edges pass the ends of the numbers", () => {
    const lone = table({ x: [1e308], y: [1], color: [1] });
    const alone = build({ marks: [heatmap(lone, { x: "x", y: "y", color: "color" })], x: LOG });
    const [from, to] = alone.model.panels()[0]!.x.domain;
    expect(from! / 1e307).toBeCloseTo(1, 6);
    expect(to).toBe(Number.MAX_VALUE);
    const far = table({ x: [1e-300, 1e300], y: [10, 10], color: [1, 2] });
    const marks = [heatmap(far, { x: "x", y: "y", color: "color", colors: SHADES })];
    const { model } = build({ marks, x: LOG, y: LOG, legend: false });
    const { x, y } = model.panels()[0]!;
    const raster = model
      .drawnMarks()[0]!
      .geometry.find((g): g is RasterGeometry => g.kind === "raster")!;
    withPicker(model);
    for (const [px, value, level] of [
      [x.map(1) - 2, "1", 0],
      [x.map(1) + 2, "2", 255],
    ] as const) {
      expect(model.inspect(px, y.map(10))?.points[0]?.text).toBe(value);
      const column = Math.floor(((px - raster.x) / raster.width) * raster.columns);
      expect(raster.pixels[column * 4]).toBe(level);
    }
  });

  it("read contours' grid, levels, and extents from the rows both axes place", () => {
    // Ten rows at x = 0, each at a y of its own, far past the grid in every way.
    const extra = Array.from({ length: 10 }, (_, k) => k);
    const rows = table({
      x: [1, 10, 1, 10, ...extra.map(() => 0)],
      y: [1, 1, 10, 10, ...extra.map((k) => 100 + k)],
      z: [0, 10, 0, 10, ...extra.map(() => 1000)],
    });
    const drawn = (data: typeof rows) =>
      build({ marks: [contour(data, { x: "x", y: "y", color: "z" })], x: LOG, y: LOG }).model;
    const model = drawn(rows);
    expect(model.panels()[0]!.y.domain).toEqual([1, 10]);
    expect(model.series().map((s) => s.label)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
      "9",
    ]);
    expect(model.omissionText()).toEqual([
      "Not drawn: 10 rows with x at or below zero on a log scale.",
    ]);
    // None left: no contours, still said, and no room taken from other marks, or in a facet.
    const lost = table({ x: [0, 0], y: [1, 1e9], z: [1, 10] });
    const beside = histogram(table({ v: [1, 10, 100] }), { x: "v", bins: 2 });
    for (const thresholds of [5, [5, 10]]) {
      const none = contour(lost, { x: "x", y: "y", color: "z", thresholds });
      const { model } = build({ marks: [none, beside], x: LOG });
      expect(model.panels()[0]!.y.domain).toEqual(
        build({ marks: [beside], x: LOG }).model.panels()[0]!.y.domain,
      );
      expect(model.omissionText()).toEqual([
        "Not drawn: 2 rows with x at or below zero on a log scale.",
      ]);
    }
    // A level field on linear axes has no lines either, and still its axes.
    const level = table({ x: [-1, 1, -1, 1], y: [5, 5, 50, 50], z: [3, 3, 3, 3] });
    const flat = build({ marks: [contour(level, { x: "x", y: "y", color: "z" })] }).model;
    expect(flat.panels()[0]!.x.domain).toEqual([-1, 1]);
    const split = table({
      x: [1, 10, 1, 10, 0, 0],
      y: [1, 1, 10, 10, 100, 1000],
      z: [0, 10, 0, 10, 1, 2],
      g: ["a", "a", "a", "a", "b", "b"],
    });
    const faceted = (scope: "chart" | "panel") =>
      build({
        marks: [contour(split, { x: "x", y: "y", color: "z" })],
        x: LOG,
        y: { scope },
        facet: facet("g"),
      }).model.panels();
    expect(faceted("chart").map(({ y }) => y.domain)).toEqual([
      [1, 10],
      [1, 10],
    ]);
    expect(faceted("panel")[1]!.y.domain[1]).toBeLessThan(100);
  });

  it("draw a heatmap's rows as they arrive as if all were there at once, fitting y to what x shows", async () => {
    heatmapUpdates(true);
    await vi.dynamicImportSettled();
    const columns = { x: [1, 10, 0, 100], y: [1, 1, 1, 10], color: [1, 2, 9, 3] };
    const more = { x: [3, 1000, -1, 5e6], y: [100, 1000, 1, 0], color: [4, 5, 6, 7] };
    const live = table(columns);
    const of = (data: typeof live) => {
      const marks = [heatmap(data, { x: "x", y: "y", color: "color" })];
      return build({ marks, x: LOG, y: LOG }).model;
    };
    const drawn = (model: ChartModel) => {
      const scene = model.scene(estimateText);
      const raster = scene.panels[0]!.marks.find((g): g is RasterGeometry => g.kind === "raster")!;
      const { x, y } = model.panels()[0]!;
      const { cells: _cells, draw: _draw, source: _source, key: _key, ...image } = raster;
      const bytes = Array.from(raster.pixels.subarray(0, raster.columns * raster.rows * 4));
      return { ...image, pixels: bytes, x: x.domain, y: y.domain, left: model.omissionText() };
    };
    const model = of(live);
    live.append(more);
    const whole = table({
      x: [...columns.x, ...more.x],
      y: [...columns.y, ...more.y],
      color: [...columns.color, ...more.color],
    });
    const now = drawn(model);
    expect(now).toEqual(drawn(of(whole)));
    expect(now.left).toEqual([
      "Not drawn: 2 rows with x at or below zero on a log scale; 1 row with y at or below zero on a log scale.",
    ]);
    // Cells at 1 to 1,000: the row far out along x, whose y has no place, makes none.
    expect(now.x.map((v) => Number(v.toPrecision(4)))).toEqual([0.5774, 3162]);
    // Rows at 1 to 3 alone in view: y from its cell at 1 to the one at 100.
    setViewport(model, [0.8, 4]);
    const [lo, hi] = drawn(model).y;
    expect([lo, hi].map((v) => Number(v.toPrecision(4)))).toEqual([0.3162, 316.2]);
  });

  it("refuse a width in the field's units", () => {
    const marks = [heatmap(grid, { x: "x", y: "y", color: "color", xStep: 10 })];
    expect(() => build({ marks, x: LOG })).toThrow(
      "heatmap xStep: has no one width on a log x axis; drop it, or give x1 and x2",
    );
  });
});
