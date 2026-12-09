// Strokes and markers at a plot's edges: the plot's clip reaches past the
// ends of fitted axes by half the widest stroke, so a line at its highest
// value or an outline on the baseline draws whole, while ends set or
// viewed still cut what lies past them; and areas draw markers as lines
// do, a lone observation's included.
import { inflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { category, time } from "../../src/data/column.ts";
import { col } from "../../src/data/expr.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { rule } from "../../src/marks/rule.ts";
import { segment } from "../../src/marks/segment.ts";
import { facet } from "../../src/model/facet.ts";
import type { ChartConfig } from "../../src/model/model.ts";
import { ChartModel } from "../../src/model/model.ts";
import { rangeNavigator } from "../../src/model/navigator.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG, type StaticOptions } from "../../src/render/static.ts";
import { timeBreaks } from "../../src/scale/breaks.ts";
import type { AreaGeometry, PointGeometry, Rect } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";

const rows = table({ x: [0, 1, 2], y: [1, 3, 2] });

/** The scene's only panel: its plot, and what geometry cut to it is cut to. */
function panelOf(config: ChartConfig, view?: readonly [number, number]) {
  const model = new ChartModel(config, undefined, staticCompilers());
  model.setSize(300, 200, 1);
  if (view) model.setView("x", "", view);
  const [panel] = model.scene(estimateText).panels;
  return { plot: panel!.plot, clip: panel!.clip ?? panel!.plot, panel: panel! };
}

/** The rectangle `clip` reaches past `plot` by on each side: left, top, right, bottom. */
function room(plot: Rect, clip: Rect): number[] {
  return [
    plot.x - clip.x,
    plot.y - clip.y,
    clip.x + clip.width - plot.x - plot.width,
    clip.y + clip.height - plot.y - plot.height,
  ];
}

/** The rectangles of the SVG's plot clip paths, as x, y, width, height. */
function svgClips(svg: string): number[][] {
  return [...svg.matchAll(/<clipPath id="[^"]+-clip-\d+"><rect ([^/]*)\/>/g)].map((match) =>
    ["x", "y", "width", "height"].map((name) =>
      Number(new RegExp(`${name}="([\\d.-]+)"`).exec(match[1]!)?.[1] ?? 0),
    ),
  );
}

/** The rectangles a PDF's page cuts to (`re W n`), in its points. */
function pdfClips(bytes: Uint8Array): number[][] {
  const text = Buffer.from(bytes).toString("latin1");
  let content = "";
  for (const match of text.matchAll(/stream\r?\n([\s\S]*?)endstream/g)) {
    try {
      content += inflateSync(Buffer.from(match[1]!, "latin1")).toString("latin1");
    } catch {
      content += match[1];
    }
  }
  return [...content.matchAll(/([\d.-]+) ([\d.-]+) ([\d.-]+) ([\d.-]+) re W n/g)].map((match) =>
    match.slice(1, 5).map(Number),
  );
}

describe("room for strokes at a plot's edges", () => {
  it("reaches past fitted ends by half the widest stroke, in the scene, SVG, and PDF", () => {
    const thin = panelOf({ marks: [line(rows, { x: "x", y: "y" })] });
    // The theme's 2 px lines reach 1 px past the values they stand on.
    expect(room(thin.plot, thin.clip)).toEqual([1, 1, 1, 1]);
    const wide = panelOf({ marks: [line(rows, { x: "x", y: "y", strokeWidth: 6 })] });
    expect(room(wide.plot, wide.clip)).toEqual([3, 3, 3, 3]);
    // The domains stay as they were: only the cut moves.
    const options: StaticOptions = {
      width: 300,
      height: 200,
      marks: [line(rows, { x: "x", y: "y", strokeWidth: 6 })],
    };
    const { plot, clip } = wide;
    expect(svgClips(renderToSVG(options))).toEqual([[clip.x, clip.y, clip.width, clip.height]]);
    expect(thin.plot).toEqual(plot);
    // PDF measures its labels apart, so its plot differs: the widths it cuts at do as the strokes'.
    const [thick] = pdfClips(renderToPDF(options));
    const [narrow] = pdfClips(renderToPDF({ ...options, marks: [line(rows, { x: "x", y: "y" })] }));
    expect([thick![2]! - narrow![2]!, thick![3]! - narrow![3]!]).toEqual([4, 4]);
  });

  it("takes the widest of the marks' strokes and their looks by series", () => {
    const series = table({ x: [0, 1, 0, 1], y: [1, 2, 2, 1], s: category(["a", "a", "b", "b"]) });
    const { plot, clip } = panelOf({
      marks: [
        line(series, {
          x: "x",
          y: "y",
          series: "s",
          style: { by: { field: "s", map: { b: { strokeWidth: 8 } } } },
        }),
      ],
    });
    expect(room(plot, clip)).toEqual([4, 4, 4, 4]);
  });

  it("reads strokes as drawn: widths a channel gives, and segments' widths and caps", () => {
    const widths = table({
      x: [0, 1, 2],
      y: [1, 3, 2],
      w: [2, 12, 4],
      g: category(["s", "s", "s"]),
    });
    const encoded = panelOf({
      marks: [
        line(widths, {
          x: "x",
          y: "y",
          series: "g",
          encode: { strokeWidth: { field: "w", scale: { type: "identity" } } },
        }),
      ],
    });
    expect(room(encoded.plot, encoded.clip)).toEqual([6, 6, 6, 6]);
    const spans = table({ a: [0, 2], b: [1, 3], y: [1, 2] });
    const wide = panelOf({ marks: [segment(spans, { x: ["a", "b"], y: "y", width: 20 })] });
    expect(room(wide.plot, wide.clip)).toEqual([10, 10, 10, 10]);
    // A thin segment's arrowheads reach half their base past their tips' row.
    const arrows = panelOf({
      marks: [segment(spans, { x: ["a", "b"], y: "y", width: 1, caps: { to: "arrow" } })],
    });
    expect(room(arrows.plot, arrows.clip)).toEqual([4, 4, 4, 4]);
    // Bars without outlines reach nowhere: they cut at the plot.
    const bars = panelOf({
      marks: [bar(table({ g: category(["a"]), v: [1] }), { x: "g", y: "v" })],
    });
    expect(bars.panel.clip).toBeUndefined();
  });

  it("cuts at ends a domain or a view sets, and along y while x is viewed", () => {
    const fixed = panelOf({ marks: [line(rows, { x: "x", y: "y" })], y: { domain: [0, 3] } });
    // y set: its ends cut at the plot; x is fitted still.
    expect(room(fixed.plot, fixed.clip)).toEqual([1, 0, 1, 0]);
    const viewed = panelOf({ marks: [line(rows, { x: "x", y: "y" })] }, [0.5, 1.5]);
    // Zoomed along x: lines run on past its ends, and y fits only what is within them.
    expect(viewed.panel.clip).toBeUndefined();
    const both = panelOf({
      marks: [line(rows, { x: "x", y: "y" })],
      x: { domain: [0, 2] },
      y: { domain: [0, 3] },
    });
    expect(both.panel.clip).toBeUndefined();
  });

  it("cuts along an axis where a mark's scale of the chart's own has its domain set", () => {
    const own = (domain?: [number, number]) =>
      panelOf({
        scales: { depth: { type: "linear", ...(domain && { domain }) } },
        marks: [line(rows, { x: "x", y: { field: "y", scale: "depth" }, strokeWidth: 10 })],
      });
    const fitted = own();
    expect(room(fitted.plot, fitted.clip)).toEqual([5, 5, 5, 5]);
    // As y.domain would: values past [0, 1] are cut at the plot.
    const set = own([0, 1]);
    expect(room(set.plot, set.clip)).toEqual([5, 0, 5, 0]);
  });

  it("cuts along an axis where an annotation stands on a scale of the chart's own with a set domain", () => {
    const { plot, clip } = panelOf({
      scales: { depth: { type: "linear", domain: [0, 1] } },
      marks: [
        line(rows, { x: "x", y: "y", strokeWidth: 10 }),
        rule({ y: { data: 1.005, scale: "depth" }, clip: "plot", strokeWidth: 2 }),
      ],
    });
    // Past the depth scale's top, the rule stays cut at the plot.
    expect(room(plot, clip)).toEqual([5, 0, 5, 0]);
  });

  it("reads only the marks a subplot draws", () => {
    const { model } = (() => {
      const model = new ChartModel(
        {
          scales: { depth: { type: "linear", domain: [0, 1] } },
          panels: panels([{ id: "a" }, { id: "b" }]),
          marks: [
            line(rows, { x: "x", y: "y", strokeWidth: 10, panel: "a" }),
            line(rows, { x: "x", y: { field: "y", scale: "depth" }, panel: "b" }),
          ],
        },
        undefined,
        staticCompilers(),
      );
      model.setSize(300, 400, 1);
      return { model };
    })();
    const [a, b] = model.scene(estimateText).panels;
    expect(room(a!.plot, a!.clip!)).toEqual([5, 5, 5, 5]);
    // b's line stands on the depth scale, whose domain is set: y cuts at its plot.
    expect(room(b!.plot, b!.clip!)).toEqual([1, 0, 1, 0]);
  });

  it("reads scale participation from the rows each facet draws", () => {
    const a = table({ x: [0, 1], y: [0, 1], f: ["A", "A"] });
    const b = table({ x: [0, 1], y: [0, 1], f: ["B", "B"] });
    for (const other of [
      line(b, { x: "x", y: { field: "y", scale: "depth" }, strokeWidth: 2 }),
      rule(b, { y: { field: "y", scale: "depth" }, clip: "plot", strokeWidth: 2 }),
    ]) {
      const model = new ChartModel(
        {
          marks: [line(a, { x: "x", y: "y", strokeWidth: 10 }), other],
          scales: { depth: { type: "linear", domain: [0, 1] } },
          facet: facet("f"),
          x: { scope: "panel" },
          y: { scope: "panel", nice: false },
        },
        undefined,
        staticCompilers(),
      );
      model.setSize(600, 300, 1);
      const [first, second] = model.scene(estimateText).panels;
      expect(room(first!.plot, first!.clip!)).toEqual([5, 5, 5, 5]);
      const [, top, , bottom] = room(second!.plot, second!.clip!);
      expect([top, bottom]).toEqual([0, 0]);
    }
  });

  it("leaves stroke room when a facet's set-scale series is hidden", () => {
    const data = table({ x: [0, 1], y: [0, 1], z: [0, 1], f: ["A", "A"] });
    const model = new ChartModel(
      {
        marks: [
          line(data, { x: "x", y: "y", strokeWidth: 10 }),
          line(data, { x: "x", y: { field: "z", scale: "depth" } }),
        ],
        scales: { depth: { type: "linear", domain: [0, 1] } },
        facet: facet("f"),
        y: { scope: "panel", nice: false },
      },
      undefined,
      staticCompilers(),
    );
    model.setSize(600, 300, 1);
    model.scene(estimateText);
    model.hidden.add(model.drawnMarks().find((d) => d.mark === 1)!.series[0]!.key);
    const [panel] = model.scene(estimateText).panels;
    expect(room(panel!.plot, panel!.clip!)).toEqual([5, 5, 5, 5]);
  });

  it("keeps room for rules cut to the plot", () => {
    const flat = table({ x: [0, 1], y: [0, 3] });
    const { plot, clip } = panelOf({
      marks: [
        line(flat, { x: "x", y: "y", strokeWidth: 0 }),
        rule({ y: 3, clip: "plot", strokeWidth: 20 }),
      ],
      y: { nice: false },
    });
    expect(room(plot, clip)).toEqual([10, 10, 10, 10]);
  });

  it("gives a navigator's overview the same room at its fitted ends", () => {
    const model = new ChartModel(
      { marks: [line(rows, { x: "x", y: "y", strokeWidth: 10 })], navigator: rangeNavigator() },
      undefined,
      staticCompilers(),
    );
    model.setSize(400, 300, 1);
    const panels = model.scene(estimateText).panels;
    const strip = panels.find((p) => p.key === "navigator")!;
    expect(room(strip.plot, strip.clip!)).toEqual([5, 5, 5, 5]);
    const set = new ChartModel(
      {
        marks: [line(rows, { x: "x", y: "y", strokeWidth: 10 })],
        navigator: rangeNavigator(),
        y: { domain: [0, 2] },
      },
      undefined,
      staticCompilers(),
    );
    set.setSize(400, 300, 1);
    const cut = set.scene(estimateText).panels.find((p) => p.key === "navigator")!;
    expect(room(cut.plot, cut.clip!)).toEqual([5, 0, 5, 0]);
  });

  it("keeps a category axis' sides, along which bands leave room of their own", () => {
    const bars = table({ g: category(["a", "b"]), v: [2, 3] });
    const { plot, clip } = panelOf({
      marks: [bar(bars, { x: "g", y: "v", stroke: "#000000", strokeWidth: 2 })],
    });
    // A bar's outline on the baseline and at the highest value draws whole.
    expect(room(plot, clip)).toEqual([0, 1, 0, 1]);
  });

  it("holds in specs, which load to the same cut", () => {
    const loaded = loadSpec({
      version: 1,
      width: 300,
      height: 200,
      data: { rows: { columns: { x: [0, 1, 2], y: [1, 3, 2] } } },
      marks: [{ type: "line", data: "rows", x: "x", y: "y" }],
    });
    const svg = renderToSVG({ ...loaded.config, width: 300, height: 200 });
    const direct = renderToSVG({
      width: 300,
      height: 200,
      marks: [line(rows, { x: "x", y: "y" })],
    });
    expect(svgClips(svg)).toEqual(svgClips(direct));
  });
});

describe("area markers", () => {
  const lone = table({ m: category(["Jan"]), v: [5] });

  /** The markers an area or line draws, as their centers. */
  function markersOf(config: ChartConfig): number[][] {
    const model = new ChartModel(config, undefined, staticCompilers());
    model.setSize(480, 300, 1);
    const [panel] = model.scene(estimateText).panels;
    return panel!.marks
      .filter((g) => g.key.endsWith("|markers"))
      .map((g) => {
        const { coords, count } = g as PointGeometry;
        return Array.from(coords.subarray(0, count * 2), (v) => Math.round(v * 10) / 10);
      });
  }

  it("draws a lone observation's marker, inside the plot, as a line does", () => {
    // Novi's example: one month of one series.
    const model = new ChartModel(
      { marks: [area(lone, { x: "m", y: "v", markers: true })] },
      undefined,
      staticCompilers(),
    );
    model.setSize(480, 300, 1);
    const [panel] = model.scene(estimateText).panels;
    const [marker] = markersOf({ marks: [area(lone, { x: "m", y: "v", markers: true })] });
    expect(marker).toHaveLength(2);
    const [x, y] = marker!;
    const { plot } = panel!;
    // Its radius (3 px) fits within the plot: the y domain keeps room for it.
    expect(y! - 3).toBeGreaterThanOrEqual(plot.y);
    expect(x).toBeCloseTo(plot.x + plot.width / 2, 0);
    expect(markersOf({ marks: [line(lone, { x: "m", y: "v", markers: true })] })).toHaveLength(1);
    // Without markers, none.
    expect(markersOf({ marks: [area(lone, { x: "m", y: "v" })] })).toEqual([]);
  });

  it("stands markers on each layer's value edge, in signed stacks too", () => {
    // Series b changes sign between observations; a stays positive.
    const signed = table({
      x: [0, 1, 2, 0, 1, 2],
      v: [2, 2, 2, 1, -3, 1],
      s: category(["a", "a", "a", "b", "b", "b"]),
    });
    const model = new ChartModel(
      {
        marks: [area(signed, { x: "x", y: "v", series: "s", stack: true, markers: true })],
        y: { nice: false },
      },
      undefined,
      staticCompilers(),
    );
    model.setSize(480, 300, 1);
    const [panel] = model.scene(estimateText).panels;
    const y = model.panels()[0]!.y;
    const dots = panel!.marks.filter((g) => g.key.endsWith("|markers")) as PointGeometry[];
    expect(dots).toHaveLength(2);
    const ys = dots.map((g) => Array.from({ length: g.count }, (_, i) => g.coords[i * 2 + 1]!));
    // a on zero at every x; b on a where positive, below zero (from zero) where negative.
    expect(ys[0]).toEqual([2, 2, 2].map((v) => expect.closeTo(y.map(v), 3)));
    expect(ys[1]).toEqual([3, -3, 3].map((v) => expect.closeTo(y.map(v), 3)));
    // Room for both ends' markers: the most negative and the highest values clear the plot.
    const { plot } = panel!;
    for (const at of ys.flat()) {
      expect(at - 3).toBeGreaterThanOrEqual(plot.y - 1e-6);
      expect(at + 3).toBeLessThanOrEqual(plot.y + plot.height + 1e-6);
    }
  });

  it("leaves out rows `where` leaves out and missing values, and records each marker's row", () => {
    const gaps = table({ x: [0, 1, 2, 3], v: [1, Number.NaN, 3, 4] });
    const model = new ChartModel(
      {
        marks: [
          area(gaps, {
            x: "x",
            y: "v",
            markers: "square",
            where: col("x").lt(3),
          }),
        ],
      },
      undefined,
      staticCompilers(),
    );
    model.setSize(480, 300, 1);
    const [panel] = model.scene(estimateText).panels;
    const [dots] = panel!.marks.filter((g) => g.key.endsWith("|markers")) as PointGeometry[];
    expect(dots!.count).toBe(2);
    expect(dots!.symbol).toBe("square");
  });

  it("leaves out rows a break of the x axis hides, as lines do", () => {
    const day = 86_400_000;
    // Friday to Monday: the weekend's rows are hidden.
    const days = table({
      t: time([0, 1, 2, 3].map((d) => Date.UTC(2025, 9, 10) + d * day)),
      v: [1, 2, 3, 4],
    });
    const count = (mark: ChartConfig["marks"][number]) =>
      markersOf({
        marks: [mark],
        x: { breaks: timeBreaks([{ weekdays: ["sat", "sun"] }]) },
        timeZone: "UTC",
      }).map((coords) => coords.length / 2);
    expect(count(line(days, { x: "t", y: "v", markers: true }))).toEqual([2]);
    expect(count(area(days, { x: "t", y: "v", markers: true }))).toEqual([2]);
  });

  it("draws each marker in the look of its row, as the area's color changes along it", () => {
    const flagged = table({
      x: [0, 1, 2, 3],
      v: [1, 2, 3, 2],
      flag: category(["a", "a", "b", "b"]),
      g: category(["s", "s", "s", "s"]),
    });
    const model = new ChartModel(
      {
        marks: [
          area(flagged, {
            x: "x",
            y: "v",
            series: "g",
            markers: true,
            encode: { color: { field: "flag" } },
          }),
        ],
      },
      undefined,
      staticCompilers(),
    );
    model.setSize(480, 300, 1);
    const [panel] = model.scene(estimateText).panels;
    const fills = panel!.marks
      .filter((g) => g.kind === "area")
      .map((g) => (g as AreaGeometry).fill);
    const dots = panel!.marks.filter((g) => g.key.includes("|markers")) as PointGeometry[];
    expect(dots.map((g) => g.count)).toEqual([2, 2]);
    // Each in its run's fill, as the area's stretches.
    expect(new Set(dots.map((g) => g.fill)).size).toBe(2);
    for (const g of dots) expect(fills).toContain(g.fill);
  });

  it("takes the markers' look and refuses markers of no symbol", () => {
    const [dots] = (() => {
      const model = new ChartModel(
        {
          marks: [
            area(rows, {
              x: "x",
              y: "y",
              markers: true,
              style: { marker: { radius: 5, fill: "#ff0000" } },
            }),
          ],
        },
        undefined,
        staticCompilers(),
      );
      model.setSize(300, 200, 1);
      return model
        .scene(estimateText)
        .panels[0]!.marks.filter((g) => g.key.endsWith("|markers")) as PointGeometry[];
    })();
    expect(dots!.radius).toBe(5);
    expect(dots!.fill).toBe("#ff0000");
    expect(() =>
      loadSpec({
        version: 1,
        data: { rows: { columns: { x: [0, 1], y: [1, 2] } } },
        marks: [{ type: "area", data: "rows", x: "x", y: "y", markers: "blob" }],
      } as never),
    ).toThrow(/markers/);
  });
});
