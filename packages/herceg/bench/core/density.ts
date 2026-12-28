// Contours of 1000 x 1000 grids, a 2D histogram of a million points,
// contour bands painted into a canvas that records what it is given, and
// hexagonal bins of a million and ten million points.

import { fromMatrix } from "../../src/data/matrix.ts";
import { table } from "../../src/data/table.ts";
import { polygonsDrawing } from "../../src/draw/polygons.ts";
import { estimateText } from "../../src/layout/text.ts";
import { contour } from "../../src/marks/contour.ts";
import { GridTracer } from "../../src/marks/contour-trace.ts";
import { hexbin } from "../../src/marks/hexbin.ts";
import { histogram } from "../../src/marks/histogram.ts";
import type { ChartMark } from "../../src/marks/mark.ts";
import { replaceMarks } from "../../src/marks/replace.ts";
import { ChartModel } from "../../src/model/model.ts";
import type { PolygonGeometry } from "../../src/scene/scene.ts";
import { measure, N, seeded } from "./shared.ts";

export async function run(): Promise<void> {
  const random = seeded(9);
  const normal = () => {
    const u = Math.max(random(), 1e-12);
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * random());
  };
  // Contours of 1000 x 1000 grids: a smooth field, whose ten thresholds cross
  // few cells, and uniform noise, whose cells each cross six of the ten on
  // average, traced (lines; bands' rings), then a chart's scenes as its colors
  // change, by its theme or a new mark, and as it zooms, which only project what was traced.
  const side = 1000;
  const gridXs = Float64Array.from({ length: side }, (_, i) => i);
  const fields = {
    smooth: Float64Array.from({ length: side * side }, (_, k) => {
      const [u, v] = [(k % side) / 150 - 3.33, Math.floor(k / side) / 150 - 3.33];
      return Math.exp(-(u * u + v * v)) + 0.3 * Math.sin(u * 2) * Math.cos(v * 3);
    }),
    noise: Float64Array.from({ length: side * side }, () => random()),
  };
  for (const [name, values] of Object.entries(fields)) {
    const tracer = new GridTracer({ xs: gridXs, ys: gridXs, values });
    let lo = Infinity;
    let hi = -Infinity;
    for (const v of values) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
    const levels = Array.from({ length: 10 }, (_, k) => lo + ((k + 0.5) / 10) * (hi - lo));
    measure(
      `contour: lines of a ${name} 1000 x 1000 grid at 10 levels`,
      () => {
        for (const t of levels) tracer.lines(t);
      },
      { warmup: 1, samples: 5 },
    );
    measure(
      `contour: band rings of a ${name} 1000 x 1000 grid at 10 levels`,
      () => {
        for (const t of levels) tracer.rings(t);
      },
      { warmup: 1, samples: 5 },
    );
    const chart = new ChartModel({
      marks: [
        contour(fromMatrix({ x: gridXs, y: gridXs, v: values }, { x: "x", y: "y" }), {
          x: "x",
          y: "y",
          color: "v",
          thresholds: levels,
          variant: "bands",
        }),
      ],
    });
    chart.setSize(800, 600, 1);
    chart.scene(estimateText);
    let theme = 0;
    measure(
      `contour: scene of ${name} bands, colors changed`,
      () => {
        chart.update({ marks: chart.config.marks, theme: theme++ % 2 ? "dark" : "light" });
        chart.scene(estimateText);
      },
      { warmup: 1, samples: 5 },
    );
    // A new mark for each color, as applications make them on each render.
    let marks = chart.config.marks as readonly ChartMark[];
    const { table: grid, spec } = marks[0]!;
    const { type: _, ...options } = spec;
    measure(
      `contour: scene of ${name} bands, a new mark of other colors`,
      () => {
        const colors = theme++ % 2 ? ["#fff", "#036"] : ["#fff", "#600"];
        marks = replaceMarks([contour(grid as never, { ...options, colors } as never)], marks);
        chart.update({ marks });
        chart.scene(estimateText);
      },
      { warmup: 1, samples: 5 },
    );
    let zoomed = 0;
    measure(
      `contour: scene of ${name} bands, zoomed`,
      () => {
        const half = 200 + (zoomed++ % 2) * 100;
        chart.applyViews(chart.viewChanges([500 - half, 500 + half]));
        chart.scene(estimateText);
      },
      { warmup: 1, samples: 5 },
    );
  }

  // A 2D histogram of a million points in 50 x 50 bins (steps of a fiftieth of
  // each axis' range, a hair wider so that rounding cannot leave the maximum
  // for a 51st): counted, and drawn, by a new chart each time.
  const pairsX = Float64Array.from({ length: N }, normal);
  const pairsY = Float64Array.from(pairsX, (x) => 0.5 * x + normal());
  const pairs = table({ x: pairsX, y: pairsY });
  const fiftieths = (values: Float64Array) => {
    let [lo, hi] = [Infinity, -Infinity];
    for (const v of values) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
    return { step: ((hi - lo) / 50) * (1 + 1e-12), start: lo };
  };
  const pairBins = { x: fiftieths(pairsX), y: fiftieths(pairsY) };
  measure(
    "histogram 2d: count and draw 1,000,000 points in 50 x 50 bins",
    () => {
      const chart = new ChartModel({
        marks: [histogram(pairs, { x: "x", y: "y", bins: pairBins })],
      });
      chart.setSize(800, 600, 1);
      chart.scene(estimateText);
    },
    { warmup: 1, samples: 5 },
  );

  // Bands painted into a canvas that records the calls (Node has none): the
  // drawing's own work, and the most rings it closes in one path, which
  // Chrome closes in time growing with the path (draw/polygons.ts). What
  // browsers spend painting is in the contour zoom benchmarks.
  const noise300 = Float64Array.from({ length: 300 * 300 }, () => random());
  const painted = [
    ["noise 300 x 300", 300, noise300],
    ["noise 1000 x 1000", side, fields.noise],
    ["smooth 1000 x 1000", side, fields.smooth],
  ] as const;
  for (const [name, n, values] of painted) {
    const xs = Float64Array.from({ length: n }, (_, i) => i);
    let [lo, hi] = [Infinity, -Infinity];
    for (const v of values) [lo, hi] = [Math.min(lo, v), Math.max(hi, v)];
    const chart = new ChartModel({
      marks: [
        contour(fromMatrix({ x: xs, y: xs, v: values }, { x: "x", y: "y" }), {
          x: "x",
          y: "y",
          color: "v",
          thresholds: Array.from({ length: 10 }, (_, k) => lo + ((k + 0.5) / 10) * (hi - lo)),
          variant: "bands",
        }),
      ],
    });
    chart.setSize(800, 600, 1);
    const bands = chart
      .scene(estimateText)
      .panels[0]!.marks.filter((m): m is PolygonGeometry => m.kind === "polygons");
    const paint = polygonsDrawing.canvas as Exclude<
      typeof polygonsDrawing.canvas,
      false | undefined
    >;
    const tally = recording();
    measure(
      `contour: paint ${name} bands, recorded`,
      () => {
        for (const band of bands) paint(tally.context, band, undefined as never);
      },
      { warmup: 1, samples: 5 },
    );
    tally.points = 0;
    for (const band of bands) paint(tally.context, band, undefined as never);
    console.log(
      `${"  rings closed in one path at most; points".padEnd(48)} ${tally.most.toLocaleString("en-US")}; ${tally.points.toLocaleString("en-US")}`,
    );
    tally.done();
  }

  hexbins(normal);
}

/**
 * Hexagonal bins of 1M and 10M points in 40 x 23 hexagons over a given
 * extent: counted and drawn by a new chart each time; 10,000 rows appended
 * and drawn again, which classifies only those; and hover and zoom, which
 * read no rows: the table's columns are counted as they are asked for, and
 * a read fails the run.
 */
function hexbins(normal: () => number): void {
  const extent = { x: [-5, 5], y: [-6, 6] } as const;
  for (const n of [N, 10 * N]) {
    const label = n.toLocaleString("en-US");
    const xs = Float64Array.from({ length: n }, normal);
    const ys = Float64Array.from(xs, (x) => 0.5 * x + normal());
    const pairs = table({ x: xs, y: ys });
    const chart = () => {
      const model = new ChartModel({ marks: [hexbin(pairs, { x: "x", y: "y", extent })] });
      model.setSize(800, 600, 1);
      model.scene(estimateText);
      return model;
    };
    measure(`hexbin: count and draw ${label} points in 40 x 23`, chart, {
      warmup: 1,
      samples: n > N ? 3 : 5,
    });
    const growing = table({ x: xs.slice(), y: ys.slice() });
    const model = new ChartModel({ marks: [hexbin(growing, { x: "x", y: "y", extent })] });
    model.setSize(800, 600, 1);
    model.scene(estimateText);
    const batch = 10_000;
    const more = { x: new Float64Array(batch), y: new Float64Array(batch) };
    measure(
      `hexbin: append ${batch.toLocaleString("en-US")} rows to ${label}, draw`,
      () => {
        for (let k = 0; k < batch; k++) [more.x[k], more.y[k]] = [normal(), normal()];
        growing.append(more);
        model.scene(estimateText);
      },
      { warmup: 1, samples: 10 },
    );
    // Hover and zoom read the grid's cells, never the table's rows.
    let reads = 0;
    const numbers = growing.numbers.bind(growing);
    growing.numbers = ((field: never) => {
      reads++;
      return numbers(field);
    }) as typeof growing.numbers;
    let moved = 0;
    measure(
      `hexbin: hover 50 places over ${label} rows`,
      () => {
        for (let i = 0; i < 50; i++) model.inspect(100 + ((moved++ * 37) % 600), 300);
      },
      { warmup: 1, samples: 10 },
    );
    let zoomed = 0;
    measure(
      `hexbin: zoom over ${label} rows, draw`,
      () => {
        const half = 1 + (zoomed++ % 2);
        model.applyViews(model.viewChanges([-half, half]));
        model.scene(estimateText);
      },
      { warmup: 1, samples: 10 },
    );
    console.log(`${"  rows read while hovering and zooming".padEnd(48)} ${reads}`);
    if (reads > 0) throw new Error(`hexbin: hover and zoom read the table ${reads} times`);
  }
}

/**
 * A canvas context, and a `Path2D` for the run (Node has none), that only
 * count what they are given: points, and the most rings closed in one path.
 */
function recording() {
  const global = globalThis as { Path2D?: unknown };
  const before = global.Path2D;
  const tally = {
    points: 0,
    most: 0,
    context: undefined as never as CanvasRenderingContext2D,
    /** Puts back the global `Path2D` there was. */
    done: () => {
      global.Path2D = before;
    },
  };
  class Path {
    closes = 0;
    moveTo() {
      tally.points++;
    }
    lineTo() {
      tally.points++;
    }
    closePath() {
      this.closes++;
      if (this.closes > tally.most) tally.most = this.closes;
    }
    addPath() {}
  }
  global.Path2D = Path;
  const path = new Path();
  tally.context = Object.assign(path, {
    beginPath: () => {
      path.closes = 0;
    },
    save() {},
    restore() {},
    fill() {},
    stroke() {},
  }) as never;
  return tally;
}
