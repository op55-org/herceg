// Layout: padding, titles and legends on the chart's sides or inside a
// plot, aligned, and role styles reaching the guides that draw them.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { insideAt } from "../../src/layout/place.ts";
import { estimateText } from "../../src/layout/text.ts";
import { line } from "../../src/marks/line.ts";
import { pie } from "../../src/marks/pie.ts";
import type { ChartConfig } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { AxisGuide, Panel, Scene, TextItem } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { building } from "../helpers/build.ts";
import { contractTest } from "../helpers/contracts.ts";
import { drawnLines, headersOf, legendOf, titleOf } from "../helpers/guides.ts";

const build = building();

const metrics = table({
  t: time([0, 3_600_000, 7_200_000, 10_800_000]),
  a: [3, 5, 4, 6],
  b: [1, 2, 3, 2],
});
const two = [line(metrics, { x: "t", y: "a" }), line(metrics, { x: "t", y: "b" })];
const plotOf = (scene: Scene) => scene.panels[0]!.plot;
const axis = (panel: Panel, side: AxisGuide["side"]) => panel.axes.find((a) => a.side === side);

describe("padding", () => {
  it("is automatic when left out, as charts have always been spaced", () => {
    const { scene } = build({ marks: [line(metrics, { x: "t", y: "a" })] });
    const plot = plotOf(scene);
    // A few pixels at the top for the top y label, more at the left for the labels.
    expect(plot.y).toBe(8);
    expect(plot.x).toBeGreaterThan(8);
  });

  it("of 0 lets a sparkline without axes fill its chart", () => {
    const { scene } = build(
      {
        marks: [line(metrics, { x: "t", y: "a" })],
        x: { show: false, nice: false },
        y: { show: false, nice: false },
        padding: 0,
      },
      140,
      48,
    );
    expect(plotOf(scene)).toEqual({ x: 0, y: 0, width: 140, height: 48 });
  });

  it("is whitespace outside what guides need, on each side its own", () => {
    const sparse = build({ marks: [line(metrics, { x: "t", y: "a" })], padding: 0 }).scene;
    const roomy = build({
      marks: [line(metrics, { x: "t", y: "a" })],
      padding: { top: 10, right: 20, bottom: 30, left: 40 },
    }).scene;
    const [a, b] = [plotOf(sparse), plotOf(roomy)];
    expect(b.x - a.x).toBe(40);
    expect(b.y - a.y).toBe(10);
    expect(a.y + a.height - (b.y + b.height)).toBe(30);
    expect(600 - (b.x + b.width) - (600 - (a.x + a.width))).toBe(20);
    // The top y label still has room above the plot with no padding.
    expect(a.y).toBeGreaterThanOrEqual(6);
  });

  contractTest("layout.padding.side", () => {
    // Padding given on one side leaves the others their automatic spacing.
    const marks = [line(metrics, { x: "t", y: "a" })];
    const auto = plotOf(build({ marks }).scene);
    const right = plotOf(build({ marks, padding: { right: 120 } }).scene);
    expect(right.x).toBe(auto.x);
    expect(right.y).toBe(auto.y);
    expect(right.height).toBe(auto.height);
    // The x labels' room comes on top of the padding, as with every side's own.
    const none = plotOf(build({ marks, padding: { right: 0 } }).scene);
    expect(none.x + none.width - (right.x + right.width)).toBe(120);
    const top = plotOf(build({ marks, padding: { top: 30 } }).scene);
    expect(top.x).toBe(auto.x);
    expect(top.x + top.width).toBe(auto.x + auto.width);
    expect(top.y + top.height).toBe(auto.y + auto.height);
    expect(top.y).toBeGreaterThan(30);
  });

  it("is refused when negative, from specs", () => {
    expect(() => loadSpec({ marks: [], padding: { top: -1 } }, [])).toThrow(
      "padding.top: expected a number of at least 0; received -1",
    );
  });
});

describe("titles", () => {
  it("align in the chart's width, from the theme's title style or the title's own", () => {
    const at = (config: Partial<ChartConfig>) => titleOf(build({ marks: two, ...config }).scene)!;
    expect(at({ title: "Weekly" }).x).toBe(8);
    expect(at({ title: { text: "Weekly", style: { align: "center" } } }).x).toBe(300);
    expect(at({ title: "Weekly", theme: { style: { title: { align: "end" } } } }).x).toBe(592);
    const end = titleOf(
      build({ marks: two, title: "Weekly", theme: { style: { title: { align: "end" } } } }).scene,
    )!.items[0] as TextItem;
    expect(end.anchor).toBe("end");
  });

  it("go below the chart when placed there, leaving the top to the plot", () => {
    const top = build({ marks: two, title: "Weekly" }).scene;
    const bottom = build({
      marks: two,
      title: { text: "Weekly", place: { side: "bottom" } },
    }).scene;
    expect(titleOf(bottom)!.y).toBeGreaterThan(plotOf(bottom).y + plotOf(bottom).height);
    expect(plotOf(bottom).y).toBeLessThan(plotOf(top).y);
    // Below the x labels.
    const labels = axis(bottom.panels[0]!, "bottom")!;
    const lowest = Math.max(...labels.items.map((i) => (i.type === "text" ? i.y : 0)));
    expect(titleOf(bottom)!.y).toBeGreaterThan(lowest + 10);
  });

  it("of panels align in their plot's width and take their own styles", () => {
    const { scene } = build({
      marks: [
        line(metrics, { x: "t", y: "a", panel: "a" }),
        line(metrics, { x: "t", y: "b", panel: "b" }),
      ],
      panels: panels([
        { id: "a", title: { text: "A", style: { align: "center", color: "#cc0000" } } },
        { id: "b", title: "B", style: { panelTitle: { fontSize: 16 } } },
      ]),
    });
    const [a, b] = headersOf(scene);
    const plot = scene.panels[0]!.plot;
    expect(a!.x).toBe(plot.x + plot.width / 2);
    expect(a!.anchor).toBe("middle");
    expect((a!.items[0] as TextItem).paint.color).toBe("#cc0000");
    expect((b!.items[0] as TextItem).paint.size).toBe(16);
    expect((b!.items[0] as TextItem).paint.weight).toBe(600);
  });
});

describe("legends", () => {
  const legendRow = (scene: Scene) => legendOf(scene).map(({ x, y }) => [x, y]);

  it("go above the plots by default, in rows from the left", () => {
    const { scene } = build({ marks: two });
    const entries = legendOf(scene);
    expect(entries.map((e) => e.label)).toEqual(["a", "b"]);
    expect(entries[0]!.x).toBe(8);
    expect(entries[0]!.y).toBeLessThan(plotOf(scene).y);
  });

  it("center or end their rows when aligned", () => {
    const start = legendRow(build({ marks: two }).scene);
    const center = legendRow(
      build({ marks: two, legend: { place: { side: "top", align: "center" } } }).scene,
    );
    const end = legendRow(
      build({ marks: two, legend: { place: { side: "top", align: "end" } } }).scene,
    );
    const width = start[1]![0]! - start[0]![0]! + estimateText("b", "12px sans-serif");
    expect(center[0]![0]!).toBeGreaterThan(start[0]![0]!);
    expect(end[0]![0]!).toBeGreaterThan(center[0]![0]!);
    expect(end[0]![0]! + width).toBeLessThanOrEqual(592 + 20);
  });

  it("go below the plots, under the x labels, giving the top back", () => {
    const top = build({ marks: two }).scene;
    const below = build({ marks: two, legend: { place: { side: "bottom" } } }).scene;
    const plot = plotOf(below);
    expect(plot.y).toBeLessThan(plotOf(top).y);
    expect(legendOf(below)[0]!.y).toBeGreaterThan(plot.y + plot.height + 20);
    expect(legendOf(below)[0]!.y).toBeLessThan(300);
  });

  it("stand in a column beside the plots on the left or right", () => {
    const right = build({ marks: two, legend: { place: { side: "right" } } }).scene;
    const entries = legendOf(right);
    const plot = plotOf(right);
    expect(entries[0]!.x).toBe(entries[1]!.x);
    expect(entries[1]!.y).toBeGreaterThan(entries[0]!.y);
    expect(entries[0]!.x).toBeGreaterThan(plot.x + plot.width);
    const left = build({ marks: two, legend: { place: { side: "left" } } }).scene;
    expect(legendOf(left)[0]!.x).toBe(8);
    expect(plotOf(left).x).toBeGreaterThan(plotOf(right).x);
    // The plots keep the top, and keep clear of a legend beside them.
    expect(plotOf(right).width).toBeLessThan(plotOf(build({ marks: two }).scene).width);
  });

  it("go inside a plot at a corner, taking no room from it", () => {
    const plain = plotOf(build({ marks: two, legend: { place: { side: "top" } } }).scene);
    const { scene } = build({ marks: two, legend: { place: { inside: "top-right", inset: 10 } } });
    const plot = plotOf(scene);
    expect(plot.y).toBeLessThan(plain.y);
    const entries = legendOf(scene);
    expect(entries[0]!.y).toBeGreaterThan(plot.y);
    expect(entries[0]!.x).toBeGreaterThan(plot.x + plot.width / 2);
    expect(insideAt("top-right", { x: 0, y: 0, width: 100, height: 50 }, 20, 10, 8)).toEqual({
      x: 72,
      y: 8,
    });
    expect(insideAt("bottom", { x: 0, y: 0, width: 100, height: 50 }, 20, 10, 8)).toEqual({
      x: 40,
      y: 32,
    });
  });

  it("show for one series when asked for by an object", () => {
    expect(legendOf(build({ marks: [two[0]!] }).scene)).toEqual([]);
    expect(
      legendOf(build({ marks: [two[0]!], legend: { place: { side: "bottom" } } }).scene),
    ).toHaveLength(1);
  });

  it("paint a layout mark's room as plots are painted, its halos on the fill", () => {
    const shares = table({ k: ["x", "y"], v: [1, 2] });
    const style = { plot: { fill: "#202020", stroke: "#999999" } };
    const alone = build({ marks: [pie(shares, { category: "k", value: "v" })], theme: { style } });
    expect(alone.scene.panels[0]!.frame).toEqual({
      fill: "#202020",
      stroke: "#999999",
      strokeWidth: 1,
    });
    const svg = renderToSVG({
      width: 600,
      height: 300,
      marks: [pie(shares, { category: "k", value: "v" })],
      theme: { style },
    });
    expect(svg).toContain('fill="#202020"');
  });

  it("write their labels in the legend's own style", () => {
    const { scene } = build({
      marks: two,
      legend: { style: { legendLabel: { fontSize: 15, color: "#123456" } } },
    });
    const legend = scene.guides.find((g) => g.kind === "legend")!;
    expect(legend.kind === "legend" && legend.label.size).toBe(15);
    const label = legend.items.find((i): i is TextItem => i.type === "text")!;
    expect([label.paint.size, label.paint.color]).toEqual([15, "#123456"]);
    expect(
      renderToSVG({
        marks: two,
        width: 600,
        height: 300,
        legend: { style: { legendLabel: { color: "#123456" } } },
      }),
    ).toContain('fill="#123456">a</text>');
  });
});

describe("axis and plot styles", () => {
  it("color each axis' tick labels as its own style says, so twin axes match their series", () => {
    const { scene } = build({
      marks: [
        line(metrics, { x: "t", y: "a", stroke: "#cc0000" }),
        line(metrics, { x: "t", y: "b", axis: "right", stroke: "#0000cc" }),
      ],
      y: { style: { tickLabel: { color: "#cc0000" }, axisTitle: { fontWeight: 700 } }, title: "a" },
      yRight: { style: { tickLabel: { color: "#0000cc", fontSize: 14 } } },
    });
    const panel = scene.panels[0]!;
    const label = (a: AxisGuide) => a.items.find((i): i is TextItem => i.type === "text")!.paint;
    expect(label(axis(panel, "left")!).color).toBe("#cc0000");
    expect(label(axis(panel, "right")!)).toMatchObject({ color: "#0000cc", size: 14 });
    expect(label(axis(panel, "bottom")!).color).toBe(scene.theme.muted);
    const title = axis(panel, "left")!.items.find(
      (i): i is TextItem => i.type === "text" && i.text === "a",
    )!;
    expect(title.paint.weight).toBe(700);
  });

  it("measure each axis' labels in its own font, so larger labels get room", () => {
    // x labels of a format, the first no wider than the rest (not written
    // whole), so the y labels alone set the left margin.
    const x = { format: { hour: "2-digit" } } as const;
    const small = plotOf(build({ marks: two, x }).scene);
    const large = plotOf(
      build({ marks: two, x, y: { style: { tickLabel: { fontSize: 20 } } } }).scene,
    );
    expect(large.x).toBeGreaterThan(small.x);
  });

  it("draw grid lines and axis lines as their styles say, in SVG", () => {
    const svg = renderToSVG({
      marks: two,
      width: 600,
      height: 300,
      y: { style: { grid: { dash: "--", stroke: "#aaaaaa" } } },
      x: { style: { axisLine: { stroke: "#000000", strokeWidth: 2 } } },
    });
    expect(svg).toContain('stroke="#aaaaaa" stroke-dasharray="3.7 1.6" fill="none"');
    expect(svg).toContain('stroke="#000000" stroke-width="2" fill="none"');
  });

  it("give a plot a background under its grid lines and a border over its data", () => {
    const svg = renderToSVG({
      marks: two,
      width: 600,
      height: 300,
      theme: { style: { plot: { fill: "#fafafa", stroke: "#333333" } } },
    });
    const fill = svg.indexOf('fill="#fafafa"');
    const grid = svg.indexOf('stroke="#e8ebf0"');
    const data = svg.indexOf("clip-path=");
    const border = svg.indexOf('stroke="#333333"');
    expect(fill).toBeGreaterThan(0);
    expect(fill).toBeLessThan(grid);
    expect(border).toBeGreaterThan(data);
    const own = build({
      marks: [
        line(metrics, { x: "t", y: "a", panel: "p" }),
        line(metrics, { x: "t", y: "b", panel: "q" }),
      ],
      panels: panels([{ id: "p", style: { plot: { fill: "#eeeeee" } } }, { id: "q" }]),
    }).scene;
    expect(own.panels.map((p) => p.frame?.fill)).toEqual(["#eeeeee", undefined]);
  });

  it("take subplots' own axis styles over the chart's", () => {
    const { scene } = build({
      marks: [
        line(metrics, { x: "t", y: "a", panel: "p" }),
        line(metrics, { x: "t", y: "b", panel: "q" }),
      ],
      panels: panels([{ id: "p", y: { style: { tickLabel: { color: "#00aa00" } } } }, { id: "q" }]),
      y: { style: { tickLabel: { color: "#aa0000" } } },
    });
    const label = (i: number) =>
      axis(scene.panels[i]!, "left")!.items.find((x): x is TextItem => x.type === "text")!.paint
        .color;
    expect([label(0), label(1)]).toEqual(["#00aa00", "#aa0000"]);
  });
});

describe("guide text", () => {
  it("breaks a chart's title into lines, keeping room for each", () => {
    const one = build({ marks: two, title: "Weekly" }).scene;
    const lines = build({ marks: two, title: "Weekly\nby service" }).scene;
    const items = drawnLines(titleOf(lines)!.items as TextItem[]);
    expect(items.map((i) => i.text)).toEqual(["Weekly", "by service"]);
    const step = items[0]!.paint.lineHeight;
    expect(items[1]!.y - items[0]!.y).toBe(step);
    // The block is centered in the title's room, which grows by a line, as the plot moves down.
    expect((items[0]!.y + items[1]!.y) / 2).toBe(titleOf(one)!.y + step / 2);
    expect(plotOf(lines).y - plotOf(one).y).toBe(step);
  });

  it("draws boxes behind titles, tick labels, and legend labels, keeping room for the title's", () => {
    const box = { background: { fill: "#ffeeaa", radius: 2 }, padding: 3 };
    const { scene } = build({
      marks: two,
      title: { text: "Weekly", style: box },
      y: { style: { tickLabel: box } },
      legend: { style: { legendLabel: box } },
    });
    const title = titleOf(scene)!.items[0] as TextItem;
    // A box's edge goes where its text's would; the text moves in by the padding.
    expect(title.box).toMatchObject({ x: 8, height: title.paint.lineHeight + 6 });
    expect(title.x).toBe(11);
    const label = axis(scene.panels[0]!, "left")!.items.find(
      (i): i is TextItem => i.type === "text",
    )!;
    expect(label.box!.x + label.box!.width).toBeCloseTo(label.x + 3);
    const legend = scene.guides.find((g) => g.kind === "legend")!;
    expect(legend.items.some((i) => i.type === "text" && i.box)).toBe(true);
    // The plot moves down by the title's box (its line height and padding
    // over the title's usual room), the legend row's (padding over a line),
    // and the y labels' (half their box over half their text: 11 over 6).
    const plain = build({ marks: two, title: "Weekly" }).scene;
    const titleRoom = Math.max(16, title.paint.lineHeight) - 16 + 6;
    expect(plotOf(scene).y - plotOf(plain).y).toBe(titleRoom + 6 + 5);
    // Boxes stay inside the room kept for them.
    const legendBox = legend.items.find((i): i is TextItem => i.type === "text" && !!i.box)!.box!;
    expect(title.box!.y + title.box!.height).toBeLessThanOrEqual(legendBox.y);
    expect(legendBox.y + legendBox.height).toBeLessThanOrEqual(plotOf(scene).y);
    const top = axis(scene.panels[0]!, "left")!
      .items.filter((i): i is TextItem => i.type === "text")
      .reduce((a, b) => (a.y < b.y ? a : b));
    expect(top.box!.y).toBeGreaterThanOrEqual(legendBox.y + legendBox.height);
    const svg = renderToSVG({
      marks: two,
      width: 600,
      height: 300,
      title: { text: "Weekly", style: box },
    });
    expect(svg).toMatch(
      /<rect x="8" y="[\d.]+" width="[\d.]+" height="25" rx="2" fill="#ffeeaa"\/><text/,
    );
  });

  it("put x labels below the reach of y labels' boxes", () => {
    const { scene } = build(
      {
        marks: two,
        y: {
          domain: [0, 6],
          style: { tickLabel: { background: { fill: "#ffeeaa" }, padding: { top: 40 } } },
        },
      },
      600,
      350,
    );
    const panel = scene.panels[0]!;
    const yBoxes = axis(panel, "left")!.items.flatMap((i) =>
      i.type === "text" && i.box ? [i.box] : [],
    );
    const bottom = Math.max(...yBoxes.map((box) => box.y + box.height));
    const xLabels = axis(panel, "bottom")!.items.filter((i): i is TextItem => i.type === "text");
    // Hanging labels' tops are their points less half their leading.
    for (const label of xLabels)
      expect(label.y - (label.paint.lineHeight - label.paint.size) / 2).toBeGreaterThanOrEqual(
        bottom,
      );
  });

  it("keep room for the text styles ask for, so large labels and titles do not meet", () => {
    const big = { fontSize: 40 };
    const { scene } = build(
      {
        marks: two,
        x: { title: "Time", style: { tickLabel: big, axisTitle: big } },
        y: { title: "ms", style: { axisTitle: big } },
        legend: { style: { legendLabel: big } },
      },
      400,
      200,
    );
    const bottom = axis(scene.panels[0]!, "bottom")!;
    const labels = bottom.items.filter(
      (i): i is TextItem => i.type === "text" && i.text !== "Time",
    );
    const title = bottom.items.find((i): i is TextItem => i.type === "text" && i.text === "Time")!;
    // Hanging labels' lines reach their size and half the leading down; the
    // title's line is centered below them.
    const { size, lineHeight } = labels[0]!.paint;
    const labelsEnd = Math.max(...labels.map((l) => l.y)) + size + (lineHeight - size) / 2;
    expect(title.y - title.paint.lineHeight / 2).toBeGreaterThanOrEqual(labelsEnd);
    expect(title.y + title.paint.lineHeight / 2).toBeLessThanOrEqual(200);
    // The y title stands clear of the left edge, a line of its own.
    const yTitle = axis(scene.panels[0]!, "left")!.items.find(
      (i): i is TextItem => i.type === "text" && i.text === "ms",
    )!;
    expect(yTitle.x - yTitle.paint.lineHeight / 2).toBeGreaterThanOrEqual(0);
    // Legend rows are as tall as their labels' lines, above the plot.
    const entries = legendOf(scene);
    expect(entries[0]!.y - 25).toBeGreaterThanOrEqual(0);
    expect(entries[0]!.y + 25).toBeLessThanOrEqual(plotOf(scene).y);
  });

  it("gives guide text halos as their styles ask, over what they are drawn on", () => {
    const { scene } = build({
      marks: [
        line(metrics, { x: "t", y: "a", panel: "p" }),
        line(metrics, { x: "t", y: "b", panel: "p" }),
      ],
      panels: panels([{ id: "p", style: { plot: { fill: "#202020" } } }]),
      theme: {
        style: { tickLabel: { halo: "auto" }, legendLabel: { halo: "auto", color: "#eeeeee" } },
      },
      legend: { place: { inside: "top-left" } },
    });
    const tick = axis(scene.panels[0]!, "left")!.items.find(
      (i): i is TextItem => i.type === "text",
    )!;
    // Tick labels beside the plot are on the chart's white background.
    expect(tick.halo).toEqual({ color: "#ffffff", width: 3, opacity: 1 });
    // A legend inside the plot is on its dark fill.
    const legend = scene.guides.find((g) => g.kind === "legend")!;
    const label = legend.items.find((i): i is TextItem => i.type === "text")!;
    expect(label.halo).toEqual({ color: "#202020", width: 3, opacity: 1 });
  });
});

describe("style colors", () => {
  it("read CSS variables in axis, title, and halo styles as the theme's are", () => {
    const options = {
      marks: two,
      width: 600,
      height: 300,
      title: { text: "Weekly", style: { color: "var(--ink, #123456)" } },
      y: { style: { tickLabel: { color: "var(--ink, #ff0000)" } } },
      theme: {
        style: { title: { halo: { color: "var(--paper, #fafafa)" } } },
      },
    };
    const svg = renderToSVG(options);
    expect(svg).toContain('fill="#ff0000"');
    expect(svg).toContain('fill="#123456"');
    expect(svg).toContain('stroke="#fafafa"');
    expect(svg).not.toContain("var(");
    expect(() => renderToPDF(options)).not.toThrow();
    expect(() =>
      renderToSVG({ ...options, y: { style: { tickLabel: { color: "var(--ink)" } } } }),
    ).toThrow("y.style.tickLabel.color is the CSS variable var(--ink)");
  });

  it("read named colors in static output, haloed in the surface's color", () => {
    const svg = renderToSVG({
      marks: two,
      width: 600,
      height: 300,
      title: { text: "Weekly", style: { color: "yellow", halo: "auto" } },
    });
    expect(svg).toMatch(/fill="#ffff00"[^>]*stroke="#ffffff"/);
  });
});
