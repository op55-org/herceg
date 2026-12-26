// Axes the chart's guides list: on other sides, with tick layers, tick
// marks, lines, and labels turned or kept apart.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { guideCompiler } from "../../src/guides/compile.ts";
import { axis } from "../../src/guides/options.ts";
import { estimateText, lineCount } from "../../src/layout/text.ts";
import { grid } from "../../src/layout.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { GUIDE_KIT, type GuideCompiler } from "../../src/model/guides.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderSvg } from "../../src/render/svg.ts";
import type { AxisGuide, Scene, SegmentsItem, TextItem } from "../../src/scene/scene.ts";
import { validateSpec } from "../../src/spec/validate.ts";
import { contractTest } from "../helpers/contracts.ts";
import { gridAt } from "../helpers/grid.ts";
import { drawnLines } from "../helpers/guides.ts";
import { setViewport } from "../helpers/views.ts";

const guides = guideCompiler(GUIDE_KIT);
const HOUR = 3_600_000;
const start = Date.UTC(2026, 8, 28);
const week = table({
  t: time(Array.from({ length: 49 }, (_, i) => start + i * HOUR)),
  v: Array.from({ length: 49 }, (_, i) => 50 + 40 * Math.sin(i / 5)),
});

function build(config: ChartConfig, width = 800, height = 320) {
  const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config }, undefined, [
    guides,
  ]);
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

const marks = [line(week, { x: "t", y: "v" })];
const axesOf = (scene: Scene) => scene.panels[0]!.axes;
const sideOf = (scene: Scene, side: AxisGuide["side"]) =>
  axesOf(scene).find((a) => a.side === side);
/** A guide's text, a line at a time. */
const texts = (guide: AxisGuide | undefined) =>
  drawnLines((guide?.items ?? []).filter((item): item is TextItem => item.type === "text"));
const segments = (guide: AxisGuide | undefined) =>
  (guide?.items ?? []).filter((item): item is SegmentsItem => item.type === "segments");

describe("listed axes on the default side", () => {
  it("draw as the automatic axes when they ask for nothing more", () => {
    const plain = build({ marks });
    const listed = build({ marks, guides: [axis({ scale: "x" }), axis({ scale: "y" })] });
    expect(renderSvg(listed.scene, { idPrefix: "a" })).toBe(
      renderSvg(plain.scene, { idPrefix: "a" }),
    );
  });

  it("take the short form's settings, and give theirs to the scale's axis", () => {
    const { scene } = build({
      marks,
      x: { title: "Time" },
      guides: [axis({ scale: "x", format: { time: "%H" } })],
    });
    const bottom = sideOf(scene, "bottom")!;
    expect(bottom.title?.text).toBe("Time");
    expect(bottom.ticks[0]!.label).toMatch(/^\d\d$/);
  });

  it("hide the automatic axis of a scale whose axes are all elsewhere", () => {
    const { scene } = build({ marks, guides: [axis({ scale: "x", place: { side: "top" } })] });
    expect(sideOf(scene, "bottom")).toBeUndefined();
    expect(sideOf(scene, "top")).toBeDefined();
    // Grid lines stay with the scale.
    expect(gridAt(scene.panels[0]!, "y").length).toBeGreaterThan(0);
  });
});

describe("axes on other sides", () => {
  it("put an x axis above the plot, in room taken from it", () => {
    const plain = build({ marks });
    const { scene } = build({
      marks,
      guides: [axis({ scale: "x" }), axis({ scale: "x", place: { side: "top" }, title: "Hours" })],
    });
    const plot = scene.panels[0]!.plot;
    expect(plot.y).toBeGreaterThan(plain.scene.panels[0]!.plot.y + 10);
    const top = sideOf(scene, "top")!;
    expect(top.edge).toBe(plot.y);
    for (const label of texts(top)) expect(label.y).toBeLessThan(plot.y);
    expect(texts(top).at(-1)!.text).toBe("Hours");
  });

  it("put the y scale's labels on the right too", () => {
    const plain = build({ marks });
    const { scene } = build({
      marks,
      guides: [axis({ scale: "y" }), axis({ scale: "y", place: { side: "right" } })],
    });
    const plot = scene.panels[0]!.plot;
    const right = sideOf(scene, "right")!;
    expect(right.scale).toBe("y");
    expect(texts(right).map((t) => t.text)).toEqual(
      sideOf(scene, "left")!.ticks.map((t) => t.label),
    );
    for (const label of texts(right)) expect(label.x).toBeGreaterThan(plot.x + plot.width);
    expect(plot.width).toBeLessThan(plain.scene.panels[0]!.plot.width);
  });

  it("move the only y axis to the right", () => {
    const { scene } = build({ marks, guides: [axis({ scale: "y", place: { side: "right" } })] });
    expect(sideOf(scene, "left")).toBeUndefined();
    const right = sideOf(scene, "right")!;
    expect(texts(right).length).toBeGreaterThan(2);
    const plot = scene.panels[0]!.plot;
    for (const label of texts(right)) expect(label.x).toBeGreaterThan(plot.x + plot.width);
  });

  it("draw the grid of a scale whose axes are all elsewhere as the first of them says", () => {
    const data = table({ x: [0, 1], v: [0, 10] });
    const moved = (grid: boolean) =>
      build({
        marks: [line(data, { x: "x", y: "v" })],
        y: { nice: false },
        guides: [axis({ scale: "y", place: { side: "right" }, ticks: { values: [2, 8] }, grid })],
      }).scene.panels[0]!;
    expect(gridAt(moved(false), "y")).toEqual([]);
    const lines = moved(true);
    expect(gridAt(lines, "y")).toHaveLength(2);
    expect(texts(lines.axes.find((a) => a.side === "right")).map((t) => t.text)).toEqual([
      "2",
      "8",
    ]);
    // Planned once: the axis' ticks are the grid's, whatever its format leaves out.
    const unit = build({
      marks: [line(table({ x: [0, 1], v: [0, 1] }), { x: "x", y: "v" })],
      y: { nice: false },
      guides: [
        axis({
          scale: "y",
          place: { side: "right" },
          ticks: 5,
          format: { maximumFractionDigits: 0 },
          grid: true,
        }),
      ],
    }).scene.panels[0]!;
    const right = unit.axes.find((a) => a.side === "right")!;
    expect(gridAt(unit, "y")).toEqual(right.ticks.map((t) => t.position));
    // Moved, it leaves a label repeating the one before blank, as its layers do.
    expect(right.ticks.map((t) => t.label)).toEqual(["0", "1", ""]);
  });

  it("take subplots' own titles to the side an axis moves to", () => {
    const { scene } = build(
      {
        panels: panels(
          [
            { id: "a", y: { title: "First" } },
            { id: "b", y: { title: "Second" } },
          ],
          grid({ columns: 1 }),
        ),
        marks: ["a", "b"].map((panel) => line(week, { x: "t", y: "v", panel })),
        guides: [axis({ scale: "y", place: { side: "right" } })],
      },
      640,
      480,
    );
    const titles = scene.panels.map(
      (panel) => texts(panel.axes.find((a) => a.side === "right")).at(-1)!.text,
    );
    expect(titles).toEqual(["First", "Second"]);
  });

  it("leave out of a moved axis the subplots that hide it", () => {
    const { scene } = build(
      {
        panels: panels([{ id: "a", y: { show: false } }, { id: "b" }], grid({ columns: 1 })),
        marks: ["a", "b"].map((panel) => line(week, { x: "t", y: "v", panel })),
        guides: [axis({ scale: "y", place: { side: "right" } })],
      },
      640,
      480,
    );
    expect(scene.panels.map((panel) => panel.axes.some((a) => a.side === "right"))).toEqual([
      false,
      true,
    ]);
  });

  it("refuse a subplot showing an axis moved elsewhere on its default side", () => {
    expect(() =>
      build({
        panels: panels([{ id: "a", x: { show: true } }, { id: "b" }], grid({ columns: 2 })),
        marks: ["a", "b"].map((panel) => line(week, { x: "t", y: "v", panel })),
        guides: [axis({ scale: "x", place: { side: "top" } })],
      }),
    ).toThrow(
      "chart panels[0].x.show: the guides list x's axes elsewhere, which hides its axis on the bottom; drop show, or list an axis on the bottom",
    );
  });

  it("draw a moved axis in each subplot's own styles", () => {
    const { scene } = build(
      {
        panels: panels(
          [
            { id: "a", y: { style: { tickLabel: { color: "#cc0000" } } } },
            { id: "b", y: { style: { tickLabel: { color: "#00cc00" } } } },
          ],
          grid({ columns: 1 }),
        ),
        marks: ["a", "b"].map((panel) => line(week, { x: "t", y: "v", panel })),
        y: { style: { tickLabel: { color: "#0000cc" } } },
        guides: [axis({ scale: "y", place: { side: "right" } })],
      },
      640,
      480,
    );
    const colors = scene.panels.map(
      (panel) => texts(panel.axes.find((a) => a.side === "right"))[0]!.paint.color,
    );
    expect(colors).toEqual(["#cc0000", "#00cc00"]);
  });

  it("keep turned labels of a reversed axis apart", () => {
    const data = table({ x: [0, 10], v: [0, 1] });
    const { scene } = build({
      marks: [line(data, { x: "x", y: "v" })],
      x: { domain: [10, 0] },
      guides: [
        axis({
          scale: "x",
          place: { side: "top" },
          ticks: { values: [4, 5] },
          format: (v) => (v === 4 ? "a" : "a much longer label for five"),
          labels: { rotation: -5, overlap: "hide" },
        }),
      ],
    });
    expect(texts(sideOf(scene, "top")).length).toBe(1);
  });

  it("take the scale's title to the side an axis moves to", () => {
    const { scene } = build({
      marks,
      y: { title: "Value" },
      x: { title: "Time" },
      guides: [
        axis({ scale: "y", place: { side: "right" } }),
        axis({ scale: "x", place: { side: "top" } }),
      ],
    });
    expect(texts(sideOf(scene, "right")).at(-1)!.text).toBe("Value");
    expect(texts(sideOf(scene, "top")).at(-1)!.text).toBe("Time");
    expect(sideOf(scene, "left")).toBeUndefined();
    expect(sideOf(scene, "bottom")).toBeUndefined();
  });

  it("keep a scale's axis hidden where its short form hides it", () => {
    for (const place of [undefined, { side: "right" as const }]) {
      const { scene } = build({
        marks,
        y: { show: false },
        guides: [axis({ scale: "y", ...(place && { place }) })],
      });
      expect(sideOf(scene, "left")).toBeUndefined();
      expect(sideOf(scene, "right")).toBeUndefined();
    }
  });

  it("leave out axes elsewhere that are not shown, and their room", () => {
    const plain = build({ marks });
    const { scene } = build({
      marks,
      guides: [axis({ scale: "x" }), axis({ scale: "x", place: { side: "top" }, show: false })],
    });
    expect(sideOf(scene, "top")).toBeUndefined();
    expect(scene.panels[0]!.plot).toEqual(plain.scene.panels[0]!.plot);
  });

  it("put a y axis on the right beside each subplot with a y scale of its own, or a row's last", () => {
    const right = (y?: ChartConfig["y"]) =>
      build({
        panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
        marks: ["a", "b"].map((panel) => line(week, { x: "t", y: "v", panel })),
        guides: [axis({ scale: "y", place: { side: "right" } })],
        ...(y && { y }),
      }).scene.panels.map((panel) => panel.axes.some((a) => a.side === "right"));
    expect(right()).toEqual([true, true]);
    expect(right({ scope: "row" })).toEqual([false, true]);
    // Facet rows put it beside their last panel only, so they must share y.
    expect(() =>
      build({
        marks: [
          line(table({ t: [0, 1, 0, 1], v: [1, 2, 3, 4], g: ["a", "a", "b", "b"] }), {
            x: "t",
            y: "v",
          }),
        ],
        facet: facet("g", { columns: 2 }),
        y: { scope: "panel" },
        guides: [axis({ scale: "y", place: { side: "right" } })],
      }),
    ).toThrow(
      'chart guides[0].place.side: a y axis on the right stands beside each row\'s last panel, so the panels of a row must share y; give y scope "row" or "chart", repeat "all" for one beside every panel, or keep the axis on the left',
    );
  });

  it("refuse sides an axis cannot take", () => {
    expect(() => build({ marks, guides: [axis({ scale: "x", place: { side: "left" } })] })).toThrow(
      'chart guides[0].place.side: an x axis goes on the top or the bottom; received "left"',
    );
    expect(() => build({ marks, guides: [axis({ scale: "x" }), axis({ scale: "x" })] })).toThrow(
      'chart guides[1].place.side: scale x has an axis on the bottom already; give this one "top"',
    );
    // y moved beside yRight stands nearer the plot (named-axes.test.ts).
    expect(() =>
      build({
        marks: [...marks, line(week, { x: "t", y: "v", axis: "right" })],
        guides: [axis({ scale: "y", place: { side: "right" } })],
      }),
    ).not.toThrow();
  });
});

describe("tick layers", () => {
  it("draw a row of day boundaries under hourly labels", () => {
    const plain = build({ marks, x: { ticks: { every: "6 hours" }, format: { time: "%H:%M" } } });
    const { scene } = build({
      marks,
      x: { ticks: { every: "6 hours" }, format: { time: "%H:%M" } },
      guides: [
        axis({
          scale: "x",
          layers: [
            {
              id: "day",
              ticks: { every: "day" },
              format: { time: "%b %-d" },
              tick: { length: 12 },
              labels: { row: 1 },
            },
          ],
        }),
      ],
    });
    const bottom = sideOf(scene, "bottom")!;
    const labels = texts(bottom);
    const hours = labels.filter((t) => /:/.test(t.text));
    const days = labels.filter((t) => /^Sep/.test(t.text));
    expect(days.map((t) => t.text)).toEqual(["Sep 28", "Sep 29", "Sep 30"]);
    expect(days[0]!.y).toBeGreaterThan(hours[0]!.y + 8);
    // The plot gives the second row its room.
    expect(scene.panels[0]!.plot.height).toBeLessThan(plain.scene.panels[0]!.plot.height);
    // Day ticks reach further than hourly ones, drawn once where both fall.
    const coords = segments(bottom).flatMap((s) => [...s.coords]);
    const lengths = new Map<number, number>();
    for (let k = 0; k + 3 < coords.length; k += 4)
      if (coords[k] === coords[k + 2]) lengths.set(coords[k]!, coords[k + 3]! - coords[k + 1]!);
    expect(Math.max(...lengths.values())).toBe(12);
    expect(Math.min(...lengths.values())).toBe(5);
  });

  it("let a layer of higher priority label a row where labels would meet", () => {
    const { scene } = build({
      marks,
      x: { ticks: { every: "6 hours" }, format: { time: "%H:%M" } },
      guides: [
        axis({
          scale: "x",
          layers: [
            {
              id: "day",
              ticks: { every: "day" },
              format: { time: "%b %-d" },
              labels: { priority: 1 },
            },
          ],
        }),
      ],
    });
    const labels = texts(sideOf(scene, "bottom")).map((t) => t.text);
    // At midnight the date, not the hour.
    expect(labels).toContain("Sep 29");
    expect(labels.filter((label) => label === "00:00")).toHaveLength(0);
    expect(labels).toContain("06:00");
  });

  it("plan a layer about its own count of ticks", () => {
    const data = table({ x: [0, 100], v: [0, 1] });
    const { model } = build({
      marks: [line(data, { x: "x", y: "v" })],
      guides: [axis({ scale: "x", ticks: 2, layers: [{ id: "minor", ticks: 20, labels: false }] })],
    });
    expect(model.panels()[0]!.axes.get("x")!.plan.ticks).toEqual([0, 50, 100]);
    const bottom = sideOf(model.scene(estimateText), "bottom")!;
    const marked = new Set(segments(bottom).flatMap((s) => s.coords.filter((_, k) => k % 4 === 0)));
    expect(marked.size).toBeGreaterThan(15);
  });

  it("draw a layer's labels in its own style: halo and box too", () => {
    const { scene } = build({
      marks,
      guides: [
        axis({
          scale: "x",
          layers: [
            {
              id: "day",
              ticks: { every: "day" },
              format: { time: "%b %-d" },
              labels: { row: 1 },
              style: {
                tickLabel: {
                  color: "#aa0000",
                  halo: { color: "#ffffff", width: 2 },
                  background: { fill: "#eeeeee" },
                  padding: 2,
                },
              },
            },
          ],
        }),
      ],
    });
    // The automatic labels write the day at midnight too; the layer's are in the row below.
    const day = texts(sideOf(scene, "bottom"))
      .filter((t) => t.text === "Sep 29")
      .sort((a, b) => b.y - a.y)[0]!;
    expect(day.paint.color).toBe("#aa0000");
    expect(day.halo).toMatchObject({ color: "#ffffff", width: 2 });
    expect(day.box).toBeDefined();
  });

  it("keep room on y for layers' labels wider than the axis' own", () => {
    const plain = build({ marks });
    const { scene } = build({
      marks,
      guides: [
        axis({
          scale: "y",
          layers: [{ id: "mid", ticks: { values: [50] }, format: { number: ".4f" } }],
        }),
      ],
    });
    const left = sideOf(scene, "left")!;
    const mid = texts(left).find((t) => t.text === "50.0000")!;
    const width = estimateText(mid.text, mid.paint.css);
    // Labels end at the axis' gap; the widest starts inside the chart.
    expect(mid.x - width).toBeGreaterThanOrEqual(0);
    expect(scene.panels[0]!.plot.x).toBeGreaterThan(plain.scene.panels[0]!.plot.x);
  });

  it("draw minor ticks without labels", () => {
    const { scene } = build({
      marks,
      guides: [axis({ scale: "y", layers: [{ id: "minor", ticks: { every: 5 }, labels: false }] })],
    });
    const left = sideOf(scene, "left")!;
    expect(segments(left).length).toBeGreaterThan(0);
    expect(texts(left).length).toBe(left.ticks.length);
  });
});

describe("tick marks and lines", () => {
  it("point tick marks into the plot", () => {
    const { scene } = build({
      marks,
      guides: [axis({ scale: "x", tick: { direction: "in", length: 6 } })],
    });
    const bottom = sideOf(scene, "bottom")!;
    const edge = Math.round(bottom.edge) + 0.5;
    const coords = [...segments(bottom)[0]!.coords];
    // After the axis line, each tick runs from 6 pixels up to the line.
    expect(coords[5]).toBe(edge - 6);
    expect(coords[7]).toBe(edge);
  });

  it("draw a y axis' line when asked, in its own style", () => {
    const { scene } = build({
      marks,
      y: { style: { axisLine: { stroke: "#246" }, tickLabel: { color: "#246" } } },
      guides: [axis({ scale: "y", line: true })],
    });
    const left = sideOf(scene, "left")!;
    const [stroke] = segments(left);
    expect(stroke!.paint.stroke).toBe("#246");
    expect(stroke!.coords[0]).toBe(stroke!.coords[2]);
    expect(texts(left)[0]!.paint.color).toBe("#246");
  });
});

describe("tick labels", () => {
  const names = table({
    name: ["Northern Hemisphere", "Southern Hemisphere", "Equatorial Belt", "Polar Regions"],
    v: [3, 5, 2, 4],
  });

  it("turn labels and keep room for them", () => {
    const plain = build({ marks: [bar(names, { x: "name", y: "v" })] }, 300);
    const { scene } = build(
      {
        marks: [bar(names, { x: "name", y: "v" })],
        guides: [axis({ scale: "x", labels: { rotation: -45 } })],
      },
      300,
    );
    const labels = texts(sideOf(scene, "bottom"));
    expect(labels.length).toBe(4);
    for (const label of labels) {
      expect(label.angle).toBe(-45);
      expect(label.anchor).toBe("end");
    }
    expect(scene.panels[0]!.plot.height).toBeLessThan(plain.scene.panels[0]!.plot.height - 20);
  });

  it("choose the first rotation at which labels fit", () => {
    const { scene } = build(
      {
        marks: [bar(names, { x: "name", y: "v" })],
        guides: [axis({ scale: "x", labels: { rotation: { candidates: [0, -30, -90] } } })],
      },
      300,
    );
    expect(texts(sideOf(scene, "bottom"))[0]!.angle).not.toBe(0);
  });

  it("keep room for labels turned in each panel's own width", () => {
    // Labels that fit flat in a third of the chart, not in a panel's plot.
    const regions = table({
      name: ["Northwest", "Northeast", "Southwest", "Southeast"],
      v: [3, 5, 2, 4],
    });
    const ids = ["a", "b", "c"];
    const { scene } = build(
      {
        panels: panels(
          ids.map((id) => ({ id })),
          grid({ columns: 3 }),
        ),
        marks: ids.map((panel) => bar(regions, { x: "name", y: "v", panel })),
        guides: [axis({ scale: "x", labels: { rotation: { candidates: [0, -90] } } })],
      },
      780,
      300,
    );
    for (const panel of scene.panels)
      for (const label of texts(panel.axes.find((a) => a.side === "bottom"))) {
        expect(label.angle).toBe(-90);
        // Turned a quarter, a label ends at its tick and runs down from it.
        expect(label.y + estimateText(label.text, label.paint.css)).toBeLessThanOrEqual(300);
      }
  });

  it("keep room for turned labels as zooming lengthens them", () => {
    const data = table({ x: [0, 1000], v: [0, 1] });
    const { model } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        x: { format: { number: ",.4f" } },
        guides: [axis({ scale: "x", labels: { rotation: { candidates: [0, -90] } } })],
      },
      650,
      320,
    );
    for (const view of [
      [0, 1000],
      [0, 10],
      [100, 100.5],
      [5000, 905000],
    ] as const) {
      setViewport(model, [view[0], view[1]]);
      const scene = model.scene(estimateText);
      for (const label of texts(sideOf(scene, "bottom")))
        if (label.angle === -90)
          expect(label.y + estimateText(label.text, label.paint.css)).toBeLessThanOrEqual(320);
    }
  });

  it("turn labels above the plot away from it", () => {
    const { scene } = build(
      {
        marks: [bar(names, { x: "name", y: "v" })],
        guides: [axis({ scale: "x", place: { side: "top" }, labels: { rotation: -90 } })],
      },
      300,
      400,
    );
    const plot = scene.panels[0]!.plot;
    for (const label of texts(sideOf(scene, "top"))) {
      expect(label.anchor).toBe("start");
      // Turned a quarter and starting at its tick, a label runs up from it.
      expect(label.y).toBeLessThanOrEqual(plot.y);
      expect(label.y - estimateText(label.text, label.paint.css)).toBeGreaterThanOrEqual(0);
    }
  });

  it("stagger the labels they keep, every other one a lane further out", () => {
    const data = table({ x: [0, 100], v: [0, 1] });
    const { scene } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        guides: [
          axis({
            scale: "x",
            ticks: { every: 1 },
            format: { number: ".1f" },
            labels: { overlap: "stagger" },
          }),
        ],
      },
      400,
    );
    const shown = texts(sideOf(scene, "bottom")).sort((a, b) => a.x - b.x);
    expect(shown.length).toBeGreaterThan(4);
    for (let k = 1; k < shown.length; k++) expect(shown[k]!.y).not.toBe(shown[k - 1]!.y);
  });

  it("measure and align a title above the plot in its own style", () => {
    const { scene } = build({
      marks,
      guides: [
        axis({ scale: "x" }),
        axis({
          scale: "x",
          place: { side: "top" },
          title: "Hours",
          style: { axisTitle: { fontSize: 40, align: "start" } },
        }),
      ],
    });
    const top = sideOf(scene, "top")!;
    const title = texts(top).at(-1)!;
    expect(title.text).toBe("Hours");
    expect(title.anchor).toBe("start");
    expect(title.x).toBe(scene.panels[0]!.plot.x);
    // The whole title clears the labels, which clear the plot.
    const lowestLabel = Math.min(
      ...texts(top)
        .slice(0, -1)
        .map((t) => t.y),
    );
    expect(title.y + title.paint.lineHeight / 2).toBeLessThanOrEqual(lowestLabel);
    expect(title.y - title.paint.lineHeight / 2).toBeGreaterThanOrEqual(0);
  });

  it("keep labels on y one above the other unless their lines meet", () => {
    const data = table({ x: [0, 1], v: [0, 100] });
    const { scene } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        y: { title: "Load" },
        guides: [
          axis({
            scale: "y",
            ticks: { every: 10 },
            format: { number: ",.3f" },
            labels: { overlap: "hide" },
          }),
        ],
      },
      400,
      400,
    );
    const left = sideOf(scene, "left")!;
    // Eleven wide labels about 30 pixels apart all fit one above the other.
    expect(left.ticks.filter((t) => t.label).length).toBe(11);
  });

  it("keep room for turned labels' boxes, padding and all", () => {
    const data = table({ x: [0, 1], v: [0, 1] });
    for (const side of ["bottom", "top"] as const) {
      const { scene } = build(
        {
          marks: [line(data, { x: "x", y: "v" })],
          guides: [
            axis({
              scale: "x",
              place: { side },
              format: () => "X",
              labels: { rotation: -45 },
              style: {
                tickLabel: { background: { fill: "#eeeeee" }, padding: { left: 10, right: 10 } },
              },
            }),
          ],
        },
        640,
        320,
      );
      for (const label of texts(sideOf(scene, side))) {
        // The box's corners, turned about the text's point as renderers turn them.
        const { x, y, width, height } = label.box!;
        const turn = (label.angle * Math.PI) / 180;
        const ys = [x, x + width].flatMap((cx) =>
          [y, y + height].map(
            (cy) => label.y + (cx - label.x) * Math.sin(turn) + (cy - label.y) * Math.cos(turn),
          ),
        );
        expect(Math.max(...ys)).toBeLessThanOrEqual(320);
        expect(Math.min(...ys)).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("keep labels above the plot inside the chart's sides, and their boxes off the plot", () => {
    const data = table({ x: [0, 10], v: [0, 1] });
    const turnedAbove = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        guides: [
          axis({
            scale: "x",
            place: { side: "top" },
            ticks: { values: [0, 10] },
            format: () => "A very long label for a value",
            labels: { rotation: -45 },
          }),
        ],
      },
      640,
    ).scene;
    for (const label of texts(sideOf(turnedAbove, "top"))) {
      const reach = estimateText(label.text, label.paint.css) * Math.SQRT1_2;
      expect(label.x + reach).toBeLessThanOrEqual(640);
    }
    const boxed = build({
      marks: [line(data, { x: "x", y: "v" })],
      guides: [
        axis({ scale: "x" }),
        axis({
          scale: "x",
          place: { side: "top" },
          style: {
            tickLabel: { background: { fill: "#eeeeee" }, padding: { top: 20, bottom: 20 } },
          },
        }),
      ],
    }).scene;
    const plot = boxed.panels[0]!.plot;
    for (const label of texts(sideOf(boxed, "top")))
      expect(label.box!.y + label.box!.height).toBeLessThanOrEqual(plot.y);
  });

  it("keep each panel's turned labels inside the chart, whatever the panel above draws", () => {
    const data = table({ x: [0, 10], v: [0, 1] });
    const long = () => "A very long label for a value";
    for (const config of [
      {
        panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 1 })),
        marks: ["a", "b"].map((panel) => line(data, { x: "x", y: "v", panel })),
        guides: [
          axis({ scale: "x", ticks: { values: [0, 10] }, format: long, labels: { rotation: -45 } }),
        ],
      },
      {
        marks: [line(data, { x: "x", y: "v" })],
        guides: [
          axis({
            scale: "x",
            ticks: { values: [] },
            layers: [
              { id: "ends", ticks: { values: [0, 10] }, format: long, labels: { rotation: -45 } },
            ],
          }),
        ],
      },
    ] as ChartConfig[]) {
      const { scene } = build(config, 640, 400);
      for (const panel of scene.panels)
        for (const label of texts(panel.axes.find((a) => a.side === "bottom")))
          expect(
            label.x - estimateText(label.text, label.paint.css) * Math.SQRT1_2,
          ).toBeGreaterThanOrEqual(0);
    }
  });

  it("put wrapped labels above the plot as a block", () => {
    const data = table({ x: [0, 2], v: [0, 1] });
    const { scene } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        guides: [
          axis({
            scale: "x",
            place: { side: "top" },
            ticks: { values: [0, 1, 2] },
            format: (v) => `${v} one two three four five`,
            labels: { overlap: "wrap" },
          }),
        ],
      },
      300,
    );
    const plot = scene.panels[0]!.plot;
    const lines = texts(sideOf(scene, "top"));
    expect(lines.length).toBeGreaterThan(3);
    for (const line of lines)
      expect(line.y + line.paint.lineHeight / 2).toBeLessThanOrEqual(plot.y);
  });

  it("keep y labels apart where the chart's edges move them", () => {
    const data = table({ x: [0, 1], v: [0, 1] });
    const { scene } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        y: { nice: false },
        guides: [
          axis({
            scale: "y",
            layers: [
              {
                id: "big",
                ticks: { values: [0.6, 1] },
                labels: { overlap: "hide" },
                style: { tickLabel: { fontSize: 80 } },
              },
            ],
          }),
        ],
      },
      640,
      320,
    );
    const big = texts(sideOf(scene, "left")).filter((t) => t.paint.size === 80);
    for (let k = 1; k < big.length; k++)
      expect(Math.abs(big[k]!.y - big[k - 1]!.y)).toBeGreaterThanOrEqual(big[k]!.paint.lineHeight);
  });

  it("keep labels of several lines along y apart and inside the chart", () => {
    const data = table({ x: [0, 1], v: [0, 1] });
    const { scene } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        y: { nice: false },
        guides: [
          axis({
            scale: "y",
            ticks: { values: [0, 0.12, 1] },
            format: (v) => `${v}\nsecond\nthird`,
            labels: { overlap: "hide" },
            style: { tickLabel: { fontSize: 20 } },
          }),
        ],
      },
      640,
      320,
    );
    const lines = texts(sideOf(scene, "left"));
    const height = lines[0]!.paint.lineHeight;
    for (const line of lines) {
      expect(line.y - height / 2).toBeGreaterThanOrEqual(0);
      expect(line.y + height / 2).toBeLessThanOrEqual(320);
    }
    // Two blocks of three lines, not three overlapping ones.
    expect(lines).toHaveLength(6);
    // Blocks of different heights meet by both halves.
    const mixed = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        y: { nice: false },
        guides: [
          axis({
            scale: "y",
            ticks: { values: [0.5, 0.62] },
            format: (v) => (v === 0.5 ? "one" : "one\ntwo\nthree"),
            labels: { overlap: "hide" },
            style: { tickLabel: { fontSize: 20 } },
          }),
        ],
      },
      640,
      320,
    ).scene;
    expect(texts(sideOf(mixed, "left")).length).toBeLessThan(4);
  });

  it("turn labels of several lines as blocks, below the line and in the room they take", () => {
    const data = table({ x: [0, 1], v: [0, 1] });
    const turned = (format: (v: number) => string, rotation: number) =>
      build({
        marks: [line(data, { x: "x", y: "v" })],
        guides: [axis({ scale: "x", format, labels: { rotation } })],
      }).scene;
    for (const rotation of [-45, 30]) {
      const one = turned((v) => `${v}`, rotation);
      const two = turned((v) => `${v}\none`, rotation);
      const bottom = sideOf(two, "bottom")!;
      const items = bottom.items.filter((item): item is TextItem => item.type === "text");
      const labels = items.filter(({ angle }) => angle === rotation);
      expect(labels.map(({ text }) => text)).toContain("0\none");
      expect(two.panels[0]!.plot.height).toBeLessThan(one.panels[0]!.plot.height);
      // Each block's corners, turned about its first line's point, lie
      // below the axis line and inside the chart.
      for (const { y, text, paint, anchor } of labels) {
        const width = Math.max(...text.split("\n").map((t) => estimateText(t, paint.css)));
        const height = lineCount(text) * paint.lineHeight;
        const from = anchor === "end" ? -width : anchor === "middle" ? -width / 2 : 0;
        const turn = (rotation * Math.PI) / 180;
        for (const [dx, dy] of [
          [from, -paint.lineHeight / 2],
          [from + width, -paint.lineHeight / 2],
          [from, height - paint.lineHeight / 2],
          [from + width, height - paint.lineHeight / 2],
        ] as const) {
          const cy = y + dx * Math.sin(turn) + dy * Math.cos(turn);
          expect(cy).toBeGreaterThanOrEqual(bottom.edge);
          expect(cy).toBeLessThanOrEqual(320);
        }
      }
    }
  });

  it("keep turned blocks of different line counts apart where they are drawn", () => {
    const data = table({ x: [0, 100], v: [0, 1] });
    const shown = (values: number[]) =>
      sideOf(
        build({
          marks: [line(data, { x: "x", y: "v" })],
          x: { domain: [0, 100], nice: false },
          guides: [
            axis({
              scale: "x",
              ticks: { values },
              format: (v) => (v === 40 ? "0\n0\n0" : "0"),
              labels: { rotation: 45, overlap: "hide" },
            }),
          ],
        }).scene,
        "bottom",
      )!.items.filter((item) => item.type === "text" && item.angle === 45).length;
    // The taller block's middle stands farther off the line, across the shorter one's.
    expect(shown([40, 43])).toBe(1);
    expect(shown([40, 60])).toBe(2);
  });

  it("refuse turns beyond a quarter", () => {
    expect(() =>
      build({ marks, guides: [axis({ scale: "x", labels: { rotation: 270 } })] }),
    ).toThrow(
      "chart guides[0].labels.rotation: 270 degrees is beyond a quarter turn; give degrees from -90 (reading up) to 90 (reading down)",
    );
  });

  it("refuse wrapping turned labels", () => {
    expect(() =>
      build({
        marks,
        guides: [axis({ scale: "x", labels: { overlap: "wrap", rotation: -45 } })],
      }),
    ).toThrow(
      'chart guides[0].labels.overlap: "wrap" breaks labels that lie flat; drop rotation, or keep turned labels apart with "hide" or "stagger"',
    );
  });

  it("keep a layer's taller labels at the plot's ends inside the chart", () => {
    const data = table({ x: [0, 1], v: [0, 1] });
    const { scene } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        guides: [
          axis({
            scale: "y",
            layers: [
              { id: "ends", ticks: { values: [0, 1] }, style: { tickLabel: { fontSize: 80 } } },
            ],
          }),
        ],
      },
      640,
      320,
    );
    for (const label of texts(sideOf(scene, "left"))) {
      const half = label.paint.lineHeight / 2;
      expect(label.y - half).toBeGreaterThanOrEqual(0);
      expect(label.y + half).toBeLessThanOrEqual(320);
    }
  });

  it("choose a turn by the labels drawn, not the blank ticks between them", () => {
    const data = table({ x: [0, 4], v: [0, 1] });
    const { scene } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        guides: [
          axis({
            scale: "x",
            ticks: { values: [0, 1, 2, 3, 4] },
            format: (v) => (v % 2 ? "" : "A rather long label for the tick, and longer"),
            labels: { rotation: { candidates: [0, -90] } },
          }),
        ],
      },
      400,
    );
    expect(texts(sideOf(scene, "bottom")).every((t) => t.angle === -90)).toBe(true);
  });

  it("keep a label of lower priority out from under one of another size", () => {
    const { scene } = build({
      marks,
      x: { ticks: { every: "6 hours" }, format: { time: "%H:%M" } },
      guides: [
        axis({
          scale: "x",
          style: { tickLabel: { fontSize: 48 } },
          layers: [
            {
              id: "day",
              ticks: { every: "day" },
              format: { time: "%d" },
              labels: { priority: 1 },
              style: { tickLabel: { fontSize: 10 } },
            },
          ],
        }),
      ],
    });
    const labels = texts(sideOf(scene, "bottom"));
    const days = labels.filter((t) => t.paint.size === 10);
    const hours = labels.filter((t) => t.paint.size === 48);
    expect(days.length).toBeGreaterThan(0);
    // No hour label's box meets a day's.
    for (const day of days)
      for (const hour of hours) {
        const half = estimateText(hour.text, hour.paint.css) / 2;
        expect(Math.abs(hour.x - day.x)).toBeGreaterThan(half);
      }
  });

  it("keep labels' boxes apart, padding and all", () => {
    const data = table({ x: [0, 1], v: [0, 100] });
    const { scene } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        guides: [
          axis({
            scale: "y",
            ticks: { every: 10 },
            labels: { overlap: "hide" },
            style: { tickLabel: { background: { fill: "#eeeeee" }, padding: 10 } },
          }),
        ],
      },
      400,
      400,
    );
    const kept = sideOf(scene, "left")!.ticks.filter((t) => t.label);
    const tall = texts(sideOf(scene, "left"))[0]!.paint.lineHeight + 20;
    for (let k = 1; k < kept.length; k++)
      expect(Math.abs(kept[k]!.position - kept[k - 1]!.position)).toBeGreaterThanOrEqual(tall);
  });

  it("hide labels that would overlap, every n-th kept", () => {
    const data = table({ x: [0, 100], v: [0, 1] });
    const { scene } = build(
      {
        marks: [line(data, { x: "x", y: "v" })],
        guides: [axis({ scale: "x", ticks: { every: 1 }, labels: { overlap: "hide" } })],
      },
      400,
    );
    const bottom = sideOf(scene, "bottom")!;
    const shown = bottom.ticks.filter((t) => t.label);
    expect(shown.length).toBeLessThan(bottom.ticks.length / 2);
    expect(shown.length).toBeGreaterThan(2);
  });
});

describe("axis room", () => {
  const sized = (values: number[]) => line(table({ x: [0, 1, 2], v: values }), { x: "x", y: "v" });
  const plotX = (scene: Scene) => scene.panels[0]!.plot.x;

  contractTest("axis.room.fixed", () => {
    // Labels of different widths: a fixed room lines the plots up.
    const narrow = [sized([1, 5, 9])];
    const wide = [sized([100000, 500000, 900000])];
    const fixed = axis({ scale: "y", room: 28 });
    const a = build({ marks: narrow, guides: [fixed] }).scene;
    const b = build({ marks: wide, guides: [fixed] }).scene;
    expect(plotX(a)).toBe(plotX(b));
    expect(plotX(build({ marks: narrow }).scene)).not.toBe(plotX(build({ marks: wide }).scene));
    // Labels wider than the room are shortened, never drawn past it.
    const left = sideOf(b, "left")!;
    const labels = texts(left).map(({ text }) => text);
    expect(labels.some((text) => text.endsWith("…"))).toBe(true);
    for (const box of left.labelBoxes ?? [])
      expect(box.box.x).toBeGreaterThanOrEqual(plotX(b) - 28 - 0.5);
    // Bounds hold the room within them: a least room widens narrow labels'.
    const least = build({ marks: narrow, guides: [axis({ scale: "y", room: { min: 60 } })] }).scene;
    expect(plotX(least)).toBeGreaterThan(plotX(a) + 25);
    const most = build({ marks: wide, guides: [axis({ scale: "y", room: { max: 28 } })] }).scene;
    expect(plotX(most)).toBe(plotX(b));
    // Boxes and their outlines stay in the room too; where not even an
    // ellipsis fits, the label is left out.
    const boxed = (room: number) =>
      build({
        marks: wide,
        guides: [
          axis({
            scale: "y",
            room,
            style: {
              tickLabel: {
                background: { fill: "#eee", stroke: "#999", strokeWidth: 2 },
                padding: 10,
              },
            },
          }),
        ],
      }).scene;
    const roomy = boxed(40);
    for (const box of sideOf(roomy, "left")!.labelBoxes ?? [])
      expect(box.box.x - 1).toBeGreaterThanOrEqual(plotX(roomy) - 40 - 0.5);
    expect(texts(sideOf(boxed(24), "left")!).filter(({ text }) => text !== "")).toEqual([]);
    // Labels of several lines none of which fit are left out whole, their
    // boxes too, on either side.
    for (const side of ["left", "right"] as const) {
      const scale = side === "left" ? "y" : "yRight";
      const { scene } = build({
        marks: [
          line(table({ x: [0, 1, 2], v: [100000, 500000, 900000] }), {
            x: "x",
            y: "v",
            axis: side,
          }),
        ],
        guides: [
          axis({
            scale,
            room: 12,
            format: (v) => `${v}\n${v}`,
            style: {
              tickLabel: {
                background: { fill: "#eee", stroke: "#999", strokeWidth: 2 },
                padding: 10,
              },
            },
          }),
        ],
      });
      const drawn = sideOf(scene, side)!.items.filter((item) => item.type === "text" && item.box);
      expect(drawn).toEqual([]);
    }
    // Shortened before labels are chosen among: a label the room leaves
    // out gives way to one of lower priority at its tick that fits.
    const { scene: kept } = build({
      marks: [sized([0, 0.5, 1])],
      y: { domain: [0, 1] },
      guides: [
        axis({
          scale: "y",
          room: 30,
          labels: false,
          layers: [
            {
              id: "long",
              ticks: { values: [0.5] },
              format: () => "long\nlong",
              labels: { priority: 10 },
              style: { tickLabel: { background: { fill: "#eee" }, padding: 15 } },
            },
            { id: "short", ticks: { values: [0.5] }, format: () => "ok", labels: { priority: 0 } },
          ],
        }),
      ],
    });
    expect(texts(sideOf(kept, "left")).map(({ text }) => text)).toContain("ok");
    // Halos too.
    const haloed = build({
      marks: wide,
      guides: [
        axis({
          scale: "y",
          room: 40,
          style: { tickLabel: { halo: { color: "#fff", width: 20 } } },
        }),
      ],
    }).scene;
    for (const box of sideOf(haloed, "left")!.labelBoxes ?? [])
      expect(box.box.x - 10).toBeGreaterThanOrEqual(plotX(haloed) - 40 - 0.5);
  });

  it("holds a y axis on the right in its room", () => {
    const wide = [
      line(table({ x: [0, 1, 2], v: [100000, 500000, 900000] }), { x: "x", y: "v", axis: "right" }),
    ];
    const plot = (room?: number) =>
      build({ marks: wide, guides: [axis({ scale: "yRight", ...(room && { room }) })] }).scene
        .panels[0]!.plot;
    const fixed = plot(30);
    expect(800 - (fixed.x + fixed.width)).toBeLessThan(800 - (plot().x + plot().width));
  });

  it("is refused on colorbars, below zero, and short of its tick marks", () => {
    expect(() =>
      build({ marks, guides: [axis({ scale: "y", room: { min: 30, max: 20 } })] }),
    ).toThrow(
      /chart guides\[0\]\.room: expected finite pixels of at least 0, or \{ min, max \} with min no more than max/,
    );
    // Pixels given are finite; a most left out is no bound.
    for (const room of [Number.POSITIVE_INFINITY, { max: Number.POSITIVE_INFINITY }, Number.NaN])
      expect(() => build({ marks, guides: [axis({ scale: "y", room })] })).toThrow(
        /chart guides\[0\]\.room: expected finite pixels of at least 0.*; received (Infinity|NaN|\{ min: undefined, max: Infinity \})$/,
      );
    expect(() => build({ marks, guides: [axis({ scale: "y", room: { min: 20 } })] })).not.toThrow();
    // Tick marks outside the plot are not shortened: the room holds them whole.
    expect(() =>
      build({ marks, guides: [axis({ scale: "y", room: 10, tick: { length: 50 } })] }),
    ).toThrow(
      "chart guides[0].room: its tick marks reach 50 px out from the plot, past the 10 px room; give a room of at least 50 px, or shorter or inward tick marks",
    );
    const spec = (guide: object) => () =>
      validateSpec({ marks: [{ type: "line", x: "t", y: "v" }], guides: [guide] } as never);
    expect(spec({ type: "colorbar", scale: { mark: 0, channel: "color" }, room: 10 })).toThrow(
      "guides[0].room: colorbars take their own room; drop room",
    );
    expect(spec({ type: "axis", scale: "y", room: -1 })).toThrow(/^guides\[0\]\.room: expected/);
    expect(spec({ type: "axis", scale: "x", room: { min: 40, max: 20 } })).toThrow(
      "guides[0].room: expected finite pixels of at least 0, or { min, max } with min no more than max; received { min: 40, max: 20 }",
    );
  });
});

describe("x axis room", () => {
  const days = {
    id: "day",
    ticks: { every: "day" },
    format: { time: "%b %d" },
    labels: { row: 1 },
  } as const;
  const twoRows = axis({ scale: "x", layers: [days] });
  const bottomOf = (scene: Scene) => {
    const { plot } = scene.panels[0]!;
    return plot.y + plot.height;
  };
  /** The layers whose labels the axis on `side` draws, by their ids. */
  const drawnLayers = (scene: Scene, side: AxisGuide["side"] = "bottom") => [
    ...new Set((sideOf(scene, side)?.labelBoxes ?? []).map(({ layer }) => layer)),
  ];
  /** Every label drawn on `side` ends within `room` px of the plot. */
  const expectWithin = (scene: Scene, room: number, side: "top" | "bottom" = "bottom") => {
    const { plot } = scene.panels[0]!;
    for (const { box } of sideOf(scene, side)?.labelBoxes ?? [])
      if (side === "bottom")
        expect(box.y + box.height).toBeLessThanOrEqual(bottomOf(scene) + room + 0.5);
      else expect(box.y).toBeGreaterThanOrEqual(plot.y - room - 0.5);
  };

  contractTest("axis.room.x", () => {
    // Charts whose x labels need different depths keep their plots' bottoms
    // level with a fixed room: the axis takes exactly it, over 2 px of the
    // chart's own padding.
    const one = build({ marks, x: { room: 30 } }).scene;
    const two = build({ marks, x: { room: 30 }, guides: [twoRows] }).scene;
    expect(bottomOf(build({ marks }).scene)).not.toBe(
      bottomOf(build({ marks, guides: [twoRows] }).scene),
    );
    expect(bottomOf(one)).toBe(320 - 2 - 30);
    expect(bottomOf(two)).toBe(bottomOf(one));
    // The day row does not fit the room: it is left out whole, never drawn past it.
    expect(drawnLayers(two)).toEqual(["major"]);
    expectWithin(two, 30);
    // With room for both rows, both are drawn within it.
    const roomy = build({ marks, x: { room: 60 }, guides: [twoRows] }).scene;
    expect(bottomOf(roomy)).toBe(320 - 2 - 60);
    expect(drawnLayers(roomy)).toEqual(["major", "day"]);
    expectWithin(roomy, 60);
    // Above the plots, the room is taken from the top.
    const top = build({ marks, x: { place: { side: "top" }, room: 30 } }).scene;
    const below = build({ marks, x: { show: false } }).scene;
    expect(top.panels[0]!.plot.y).toBe(below.panels[0]!.plot.y + 30);
    expectWithin(top, 30, "top");
  });

  it("draws as without it at the depth the axis takes by itself", () => {
    const plain = build({ marks }).scene;
    const natural = 320 - 2 - bottomOf(plain);
    const roomed = build({ marks, x: { room: natural } }).scene;
    expect(renderSvg(roomed, { idPrefix: "a" })).toBe(renderSvg(plain, { idPrefix: "a" }));
  });

  it("leaves out rows by number from the plot outward, every layer and lane in them", () => {
    // Two layers share the second row: both are left out with it.
    const noon = {
      id: "noon",
      ticks: { values: [start + 12 * HOUR, start + 36 * HOUR] },
      format: () => "noon",
      labels: { row: 1 },
    } as const;
    const shared = (room: number) =>
      build({ marks, x: { room }, guides: [axis({ scale: "x", layers: [days, noon] })] }).scene;
    expect(drawnLayers(shared(60)).sort()).toEqual(["day", "major", "noon"]);
    expect(drawnLayers(shared(30))).toEqual(["major"]);
    // A row past a row left out goes too, though it would fit alone.
    const far = { ...noon, id: "far", labels: { row: 2, gap: 0 } } as const;
    const third = build({
      marks,
      x: { room: 30 },
      guides: [axis({ scale: "x", layers: [days, far] })],
    }).scene;
    expect(drawnLayers(third)).toEqual(["major"]);
    // A staggered row takes both its lanes or neither.
    const data = table({ x: [0, 100], v: [0, 1] });
    const staggered = (room?: number) =>
      build(
        {
          marks: [line(data, { x: "x", y: "v" })],
          ...(room !== undefined && { x: { room } }),
          guides: [
            axis({
              scale: "x",
              ticks: { every: 1 },
              format: { number: ".1f" },
              labels: { overlap: "stagger" },
            }),
          ],
        },
        400,
      ).scene;
    const lanes = (scene: Scene) => new Set(texts(sideOf(scene, "bottom")).map(({ y }) => y)).size;
    expect(lanes(staggered())).toBe(2);
    const deep = 320 - 2 - bottomOf(staggered());
    expect(lanes(staggered(deep))).toBe(2);
    // Room for one lane, not two: the row is left out, both lanes.
    expect(texts(sideOf(staggered(deep - 12), "bottom"))).toEqual([]);
    // Labels inside the plot take no room and stay.
    const inside = build({
      marks,
      x: { room: 5 },
      guides: [
        axis({
          scale: "x",
          layers: [{ id: "in", ticks: { every: "day" }, labels: { inside: true } }],
        }),
      ],
    }).scene;
    expect(drawnLayers(inside)).toEqual(["in"]);
  });

  it("draws its line and tick marks only where the room holds them and no row", () => {
    const plain = build({ marks });
    const { model, scene } = build({ marks, x: { room: 5 } });
    expect(bottomOf(scene)).toBe(320 - 2 - 5);
    const bottom = sideOf(scene, "bottom")!;
    expect(texts(bottom)).toEqual([]);
    // The line and its tick marks, as without a room.
    const strokes = (guide: AxisGuide) => segments(guide).map(({ coords }) => coords.length);
    expect(strokes(bottom)).toEqual(strokes(sideOf(plain.scene, "bottom")!));
    // The chart's description still reads the axis' range.
    expect(describeChart(model)).toBe(describeChart(plain.model));
  });

  it("does not try angles the room has no depth for, keeping labels apart instead", () => {
    const names = table({
      name: ["Northern Hemisphere", "Southern Hemisphere", "Equatorial Belt", "Polar Regions"],
      v: [3, 5, 2, 4],
    });
    const turned = (
      room?: number,
      rotation: number | { candidates: number[] } = { candidates: [0, -90] },
    ) =>
      build(
        {
          marks: [bar(names, { x: "name", y: "v" })],
          ...(room !== undefined && { x: { room } }),
          guides: [axis({ scale: "x", labels: { rotation } })],
        },
        300,
      ).scene;
    expect(texts(sideOf(turned(), "bottom")).map(({ angle }) => angle)).toEqual([
      -90, -90, -90, -90,
    ]);
    // A quarter turn needs more than 40 px: flat labels, some left out to keep them apart.
    const flat = turned(40);
    const shown = texts(sideOf(flat, "bottom"));
    expect(shown.map(({ angle }) => angle)).toEqual(shown.map(() => 0));
    expect(shown.length).toBeGreaterThan(0);
    expect(shown.length).toBeLessThan(4);
    expectWithin(flat, 40);
    // With depth for it, the quarter turn again.
    expect(texts(sideOf(turned(200), "bottom"))[0]!.angle).toBe(-90);
    // A fixed angle is kept: its row fits, or it is left out.
    expect(texts(sideOf(turned(40, -90), "bottom"))).toEqual([]);
    // With no candidate the room has depth for, flat labels thinned, as above.
    const none = texts(sideOf(turned(40, { candidates: [-45, -90] }), "bottom"));
    expect(none.map(({ text }) => text)).toEqual(shown.map(({ text }) => text));
    expect(none.map(({ angle }) => angle)).toEqual(none.map(() => 0));
    expect(texts(sideOf(turned(8, { candidates: [-45, -90] }), "bottom"))).toEqual([]);
  });

  it("keeps what is painted past the labels' boxes within the room it takes", () => {
    // Outlines 10 px wide reach 5 px past the boxes: a room of at most 60 px
    // takes them, so the labels above the plot stay in the chart.
    const outlined = build({
      marks,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      y: { show: false },
      x: {
        place: { side: "top" },
        room: { max: 60 },
        style: { tickLabel: { background: { fill: "#eee", stroke: "#999", strokeWidth: 10 } } },
      },
    }).scene;
    const boxes = sideOf(outlined, "top")!.labelBoxes!;
    expect(boxes.length).toBeGreaterThan(0);
    for (const { box } of boxes) expect(box.y - 5).toBeGreaterThanOrEqual(-0.5);
  });

  it("keeps turned labels' halos within the room, past whichever side faces out", () => {
    // Turned a quarter, the box's unpadded ends face up: its halo reaches 10 px past them.
    const haloed = build({
      marks,
      padding: { top: 0, right: 0, bottom: 0, left: 0 },
      y: { show: false },
      guides: [
        axis({
          scale: "x",
          place: { side: "top" },
          room: { max: 100 },
          labels: { rotation: -90 },
          style: {
            tickLabel: {
              background: { fill: "#eee" },
              padding: { top: 10, bottom: 10 },
              halo: { color: "red", width: 20 },
            },
          },
        }),
      ],
    }).scene;
    const boxes = sideOf(haloed, "top")!.labelBoxes!;
    expect(boxes.length).toBeGreaterThan(0);
    for (const { box } of boxes) expect(box.y - 10).toBeGreaterThanOrEqual(-0.5);
  });

  it("measures a turned label's halo past its padding as turned", () => {
    // Turned 15°, the box's padded top and bottom still face out: its halo
    // reaches 10 px past the text, all but 0.3 px within the padding.
    const tilted = (room?: number) =>
      build(
        {
          marks: [line(table({ x: [0, 1, 2], v: [1, 3, 2] }), { x: "x", y: "v" })],
          padding: { top: 0, right: 0, bottom: 0, left: 0 },
          y: { show: false },
          guides: [
            axis({
              scale: "x",
              place: { side: "top" },
              ticks: { values: [0, 1, 2] },
              ...(room !== undefined && { room }),
              labels: { rotation: -15 },
              style: {
                tickLabel: {
                  background: { fill: "#eee" },
                  padding: { top: 10, bottom: 10 },
                  halo: { color: "red", width: 20 },
                },
              },
            }),
          ],
        },
        600,
        300,
      ).scene;
    // In 45 px, every label fits.
    expect(texts(sideOf(tilted(45), "top")).map(({ text }) => text)).toEqual(["0", "1", "2"]);
    // Without a room, the depth before turned labels' overhang was measured
    // (43.7 px), and the 0.3 px the halo reaches past the turned padding.
    const depth = tilted().panels[0]!.plot.y;
    expect(depth).toBeGreaterThanOrEqual(43.7);
    expect(depth).toBeLessThan(43.7 + 0.5);
  });

  it("takes for labels of several lines what they need, bounds or not", () => {
    const lines = table({ name: ["one\ntwo\nthree", "four\nfive\nsix"], v: [1, 2] });
    const depth = (x?: ChartConfig["x"], labels?: { overlap: "wrap" }) => {
      const scene = build(
        {
          marks: [bar(lines, { x: "name", y: "v" })],
          ...(x && { x }),
          ...(labels && { guides: [axis({ scale: "x", labels })] }),
        },
        400,
      ).scene;
      return { below: 320 - 2 - bottomOf(scene), texts: texts(sideOf(scene, "bottom")) };
    };
    // Bounds that do not bind take what the labels' three lines take.
    const natural = depth().below;
    expect(depth({ room: { min: 0 } }).below).toBe(natural);
    expect(depth({ room: { max: 100 } }).below).toBe(natural);
    // Wrapped in a room for one line: their first lines, cut short.
    const cut = depth({ room: 30 }, { overlap: "wrap" });
    expect(cut.below).toBe(30);
    expect(cut.texts.map(({ text }) => text)).toEqual(["one…", "four…"]);
  });

  it("asks no least width of plots for labels it leaves out", () => {
    // Two plots in 100 px take 48 px each for x labels, which a room of 5 px leaves out.
    const narrow = (room?: number) =>
      build(
        {
          panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
          marks: ["a", "b"].map((panel) => line(week, { x: "t", y: "v", panel })),
          y: { show: false },
          ...(room !== undefined && { x: { room } }),
        },
        100,
      ).scene;
    expect(() => narrow()).toThrow(/needs at least \d+ px of width/);
    const plots = narrow(5).panels.map(({ plot }) => plot);
    expect(plots).toHaveLength(2);
    expect(plots.every(({ width }) => width > 20 && width < 48)).toBe(true);
  });

  it("keeps the lines of wrapped labels that fit, the last ending with an ellipsis", () => {
    const data = table({ x: [0, 2], v: [0, 1] });
    const wrapping = (room?: number) =>
      build(
        {
          marks: [line(data, { x: "x", y: "v" })],
          ...(room !== undefined && { x: { room } }),
          guides: [
            axis({
              scale: "x",
              ticks: { values: [0, 1, 2] },
              format: (v) => `${v} one two three four five`,
              labels: { overlap: "wrap" },
            }),
          ],
        },
        300,
      ).scene;
    const labelsOf = (scene: Scene) =>
      (sideOf(scene, "bottom")!.labelBoxes ?? []).map(({ text }) => text);
    const plain = wrapping();
    const whole = labelsOf(plain);
    expect(whole.map(lineCount)).toEqual([2, 2, 2]);
    // Room for one line: each label keeps its first, ending with an ellipsis.
    const deep = 320 - 2 - bottomOf(plain);
    const { lineHeight } = texts(sideOf(plain, "bottom"))[0]!.paint;
    const room = Math.floor(deep - lineHeight);
    const cut = wrapping(room);
    expect(labelsOf(cut)).toEqual(whole.map((text) => `${text.split("\n")[0]}…`));
    expectWithin(cut, room);
  });

  it("holds its depth within { min, max }, leaving out rows past the most", () => {
    const natural = 320 - 2 - bottomOf(build({ marks }).scene);
    expect(320 - 2 - bottomOf(build({ marks, x: { room: { min: 50 } } }).scene)).toBe(50);
    expect(320 - 2 - bottomOf(build({ marks, x: { room: { min: 10 } } }).scene)).toBe(natural);
    // The rows kept take what they need, not the most: the room of a row left out is given back.
    const most = build({ marks, x: { room: { max: 30 } }, guides: [twoRows] }).scene;
    expect(drawnLayers(most)).toEqual(["major"]);
    expect(320 - 2 - bottomOf(most)).toBe(natural);
  });

  it("lines up subplots' plots at a room they share, whatever their labels need", () => {
    const long = table({ name: ["one two three four", "five six seven eight"], v: [1, 2] });
    const short = table({ name: ["a", "b"], v: [1, 2] });
    const chart = (data: typeof short, room?: number) =>
      build(
        {
          panels: panels(
            ["a", "b"].map((id) => ({ id, ...(room !== undefined && { x: { room } }) })),
            grid({ columns: 2 }),
          ),
          marks: [
            bar(data, { x: "name", y: "v", panel: "a" }),
            bar(short, { x: "name", y: "v", panel: "b" }),
          ],
          guides: [axis({ scale: "x", labels: { overlap: "wrap" } })],
        },
        240,
      ).scene;
    const bottoms = (scene: Scene) => scene.panels.map(({ plot }) => plot.y + plot.height);
    expect(bottoms(chart(long))).not.toEqual(bottoms(chart(short)));
    expect(bottoms(chart(long, 40))).toEqual(bottoms(chart(short, 40)));
    expect(bottoms(chart(long, 40))).toEqual([320 - 2 - 40, 320 - 2 - 40]);
  });

  it("holds each subplot's y labels in its own room, and the others in the chart's", () => {
    const big = table({ name: ["a", "b"], v: [1_000_000, 2_000_000] });
    const small = table({ name: ["a", "b"], v: [1, 2] });
    const chart = (y: ChartConfig["y"], own?: number) =>
      build(
        {
          ...(y && { y }),
          panels: panels(
            [{ id: "a", ...(own !== undefined && { y: { room: own } }) }, { id: "b" }],
            grid({ columns: 2 }),
          ),
          marks: [
            bar(big, { x: "name", y: "v", panel: "a" }),
            bar(small, { x: "name", y: "v", panel: "b" }),
          ],
        },
        640,
      ).scene;
    const ends = (scene: Scene) =>
      scene.panels.map(({ plot, axes }) => {
        const right = axes.find(({ side }) => side === "right")!;
        return {
          plot: plot.x + plot.width,
          labels: Math.max(...(right.labelBoxes ?? []).map(({ box }) => box.x + box.width)),
        };
      });
    // On the right: the first panel's labels within its own 100 px, the
    // second's within the chart's 20 px, as without the first's room.
    const right = { place: { side: "right" as const }, room: 20 };
    const [a, b] = ends(chart(right, 100));
    expect(a!.labels).toBeLessThanOrEqual(a!.plot + 100 + 0.5);
    expect(a!.labels).toBeGreaterThan(a!.plot + 20 + 0.5);
    expect(b!.labels).toBeLessThanOrEqual(b!.plot + 20 + 0.5);
    expect(640 - b!.plot).toBe(640 - ends(chart(right))[1]!.plot);
    // On the left: the second panel keeps the chart's room, whatever the first's own.
    const between = ({ panels: [a, b] }: Scene) => b!.plot.x - (a!.plot.x + a!.plot.width);
    expect(between(chart({ room: 30 }, 90))).toBe(between(chart({ room: 30 }, 30)));
    expect(between(chart(undefined, 90))).toBe(between(chart(undefined)));
  });
});

describe("category names along y", () => {
  const long = (k: number) => `A product with a long name, number ${k + 1}`;
  /** Horizontal bars, one for each of `names`, in charts 390 px wide. */
  const bars = (names: readonly string[]) => [
    bar(table({ name: [...names], v: names.map((_, k) => k + 1) }), { x: "v", y: "name" }),
  ];
  const whole = Array.from({ length: 6 }, (_, k) => long(k));
  const six = bars(whole);
  const SHARE = Math.round(390 * 0.3);
  const chart = (config: Partial<ChartConfig>, width = 390) =>
    build({ marks: six, ...config }, width, 260).scene;
  const plotOf = (scene: Scene) => scene.panels[0]!.plot;
  /** Each name written on a side, and the box it is drawn in. */
  const namesOn = (scene: Scene, side: "left" | "right", panel = 0) =>
    scene.panels[panel]!.axes.find((a) => a.side === side)!.labelBoxes!.map(({ text, box }) => ({
      text,
      left: box.x,
      right: box.x + box.width,
    }));
  const automatic = chart({});
  const drawn = sideOf(automatic, "left")!.ticks.map(({ label }) => label);

  it("are shortened on a listed axis as on the automatic one, whatever overlap says", () => {
    expect(drawn).toHaveLength(6);
    for (const label of drawn) expect(label).toMatch(/^A product.*…$/);
    for (const labels of [{ overlap: "show" }, { overlap: "hide" }, { gap: 8 }] as const) {
      const scene = chart({ guides: [axis({ scale: "y", labels })] });
      const names = namesOn(scene, "left");
      expect(names.map(({ text }) => text)).toEqual(drawn);
      expect(plotOf(scene)).toEqual(plotOf(automatic));
      for (const { left } of names) expect(left).toBeGreaterThanOrEqual(0);
      // Their boxes name the category whole, for what listens to them.
      expect(sideOf(scene, "left")!.labelBoxes!.map(({ category }) => category)).toEqual(whole);
      const right = chart({ guides: [axis({ scale: "y", place: { side: "right" }, labels })] });
      expect(namesOn(right, "right").map(({ text }) => text)).toEqual(drawn);
      for (const { right: end } of namesOn(right, "right")) expect(end).toBeLessThanOrEqual(390);
    }
  });

  it("are read whole at the pointer", () => {
    const { model, scene } = build(
      { marks: six, guides: [axis({ scale: "y", labels: { overlap: "show" } })] },
      390,
      260,
    );
    const { position } = sideOf(scene, "left")!.ticks[0]!;
    expect(model.inspect(plotOf(scene).x + 5, position)!.label).toBe(long(0));
  });

  it("are shortened in their own font on the right", () => {
    const fontSize = 20;
    const scene = chart({
      guides: [axis({ scale: "y", place: { side: "right" }, style: { tickLabel: { fontSize } } })],
    });
    for (const { text, left, right } of namesOn(scene, "right")) {
      expect(text).toMatch(/…$/);
      expect(right - left).toBeLessThanOrEqual(SHARE + 0.5);
      expect(right).toBeLessThanOrEqual(390);
    }
  });

  it("are no longer in smaller print there than in the model's, for panels to have space", () => {
    const small = axis({
      scale: "y",
      place: { side: "right" },
      style: { tickLabel: { fontSize: 8 } },
    });
    expect(namesOn(chart({ guides: [small] }), "right").map(({ text }) => text)).toEqual(drawn);
    const names = whole.slice(0, 4);
    const rows = table({
      name: [...names, ...names],
      region: Array.from({ length: 8 }, (_, k) => (k < 4 ? "a" : "b")),
      v: [1, 2, 3, 4, 1, 2, 3, 4],
    });
    const facets = {
      marks: [bar(rows, { x: "v", y: "name" })],
      facet: facet("region", { columns: 2 }),
    };
    const subplots = {
      marks: ["a", "b"].map((panel) => bar(rows, { x: "v", y: "name", panel })),
      panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
    };
    for (const plots of [facets, subplots])
      expect(chart({ ...plots, x: { show: false }, guides: [small] }, 130).panels).toHaveLength(2);
  });

  it("have the room the widest written needs, though the automatic axis leaves it out", () => {
    // Bars 9 px apart: the automatic axis writes every third name, all short.
    const crowded = bars(Array.from({ length: 24 }, (_, k) => (k % 3 === 1 ? long(k) : `n${k}`)));
    const scene = chart({
      marks: crowded,
      guides: [axis({ scale: "y", labels: { overlap: "show" } })],
    });
    expect(plotOf(chart({ marks: crowded })).x).toBeLessThan(60);
    const names = namesOn(scene, "left");
    expect(names).toHaveLength(24);
    const least = Math.min(...names.map(({ left }) => left));
    expect(least).toBeGreaterThanOrEqual(0);
    expect(least).toBeLessThan(12);
  });

  it("stand in a fixed room, the plot at its edge", () => {
    for (const labels of [undefined, { overlap: "show" }, { overlap: "hide" }] as const)
      for (const room of [60, SHARE, 200]) {
        const listed = { scale: "y", room, ...(labels && { labels }) } as const;
        const scene = chart({ guides: [axis(listed)] });
        const { x } = plotOf(scene);
        // Past the chart's own 8 px.
        expect(x).toBe(8 + room);
        for (const { text, left, right } of namesOn(scene, "left")) {
          expect(text).toMatch(/^A prod.*…$/);
          expect(left).toBeGreaterThanOrEqual(x - room - 0.5);
          expect(right).toBeLessThan(x);
        }
        const moved = chart({ guides: [axis({ ...listed, place: { side: "right" } })] });
        const plot = plotOf(moved);
        for (const { left, right } of namesOn(moved, "right")) {
          expect(left).toBeGreaterThan(plot.x + plot.width);
          expect(right).toBeLessThanOrEqual(plot.x + plot.width + room + 0.5);
          expect(right).toBeLessThanOrEqual(390);
        }
      }
  });

  it("take a room's most in place of a share of the chart's width, and no more than they need", () => {
    const widest = Math.max(...whole.map((name) => estimateText(name, "12px sans-serif")));
    expect(widest).toBeGreaterThan(SHARE);
    const wide = chart({ y: { room: { max: 300 } } });
    expect(namesOn(wide, "left").map(({ text }) => text)).toEqual(whole);
    expect(plotOf(wide).x).toBe(8 + Math.ceil(widest) + 8);
    // A least alone gives names what the axis takes anyway, else their share.
    const narrow = chart({ y: { room: { min: 60 } } });
    expect(namesOn(narrow, "left").map(({ text }) => text)).toEqual(drawn);
    expect(plotOf(narrow)).toEqual(plotOf(automatic));
    const least = chart({ y: { room: { min: 180 } } });
    expect(plotOf(least).x).toBe(8 + 180);
    for (const { text, left, right } of namesOn(least, "left")) {
      expect(text).toMatch(/^A product with a long .*…$/);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(right - left).toBeGreaterThan(SHARE);
    }
  });

  it("are shortened line by line to a least room, as to a fixed one", () => {
    const lines = bars(whole.map((name, k) => `${name}\ncode ${k + 1}`));
    const at = (room: number | { min: number }, width = 390) => {
      const scene = chart({ marks: lines, y: { room } }, width);
      return { x: plotOf(scene).x, names: namesOn(scene, "left") };
    };
    // Where the room holds more than the share of the width, and just as much.
    for (const [room, width] of [
      [180, 390],
      [180, 572],
      [SHARE + 8, 390],
    ] as const) {
      const least = at({ min: room }, width);
      expect(least).toEqual(at(room, width));
      expect(least.x).toBe(8 + room);
      for (const { text } of least.names) expect(text).toMatch(/^A product.*…\ncode \d$/);
    }
    for (const [room, width] of [
      [180, 571],
      [180, 620],
      [SHARE + 9, 390],
    ] as const)
      for (const { text } of at({ min: room }, width).names) expect(text).toMatch(/\ncode \d$/);
  });

  /** The names of the y axes drawn in `scene`, each side's, and that they and the plots stand inside the chart. */
  const inside = (scene: Scene, width: number, least = 48) =>
    scene.panels.flatMap(({ plot, axes }) =>
      axes
        .filter(({ side }) => side === "left" || side === "right")
        .map(({ side, labelBoxes }) => {
          for (const { box } of labelBoxes!) {
            expect(box.x).toBeGreaterThanOrEqual(0);
            expect(box.x + box.width).toBeLessThanOrEqual(width);
            if (side === "left") expect(box.x + box.width).toBeLessThan(plot.x);
            else expect(box.x).toBeGreaterThan(plot.x + plot.width);
          }
          expect(plot.width).toBeGreaterThanOrEqual(least);
          expect(plot.x + plot.width).toBeLessThanOrEqual(width);
          return labelBoxes!.map(({ text }) => text);
        }),
    );

  it.each([
    ["the left", {}],
    ["the right", { guides: [axis({ scale: "y", place: { side: "right" } })] }],
    [
      "both sides",
      {
        guides: ["left", "right"].map((side) =>
          axis({ scale: "y", place: { side } as { side: "left" | "right" } }),
        ),
      },
    ],
  ])(
    "on %s keep their share where a room's most would crowd the plot, and are whole in a wider chart",
    (_, config) => {
      const { model } = build(
        { marks: six, y: { title: "Product", room: { max: 240 } }, ...config },
        220,
        260,
      );
      const at = (width: number) => {
        model.setSize(width, 260, 1);
        const scene = model.scene(estimateText);
        // Two sides' names and a title leave 31 px of 220, whatever the room.
        return { plot: plotOf(scene), sides: inside(scene, width, width === 220 ? 31 : 48) };
      };
      const narrow = at(220);
      for (const names of narrow.sides) for (const text of names) expect(text).toMatch(/^A.*…$/);
      // As wide as with the share alone.
      const alone = build({ marks: six, y: { title: "Product" }, ...config }, 220, 260).scene;
      expect(narrow.plot).toEqual(plotOf(alone));
      for (const names of at(720).sides) expect(names).toEqual(whole);
      expect(at(220)).toEqual(narrow);
    },
  );

  it("keep to it while a change of view plays, and grow again where a resize ends it", () => {
    const { model, scene } = build({ marks: six, y: { room: { max: 240 } } }, 220, 260);
    const still = inside(scene, 220);
    model.setTransitionDomains(new Map([["x", { range: [0, 3] }]]));
    const playing = model.scene(estimateText);
    expect(inside(playing, 220)).toEqual(still);
    expect(plotOf(playing)).toEqual(plotOf(scene));
    // Another size ends it, as charts on the page do before they draw at one.
    model.setTransitionDomains(null);
    model.setSize(720, 260, 1);
    const wide = model.scene(estimateText);
    expect(inside(wide, 720)[0]![0]).toBe(long(0));
    model.setTransitionDomains(new Map([["x", { range: [0, 3] }]]));
    for (let frame = 0; frame < 2; frame++) {
      const moving = model.scene(estimateText);
      expect(inside(moving, 720)[0]![0]).toBe(long(0));
      expect(plotOf(moving)).toEqual(plotOf(wide));
    }
    model.setTransitionDomains(null);
    model.setSize(220, 260, 1);
    expect(inside(model.scene(estimateText), 220)).toEqual(still);
  });

  it("use a crowded chart's least room whole, and a fixed room at any width", () => {
    const { scene } = build({ marks: six, y: { room: { min: 100, max: 240 } } }, 220, 260);
    expect(plotOf(scene).x).toBe(8 + 100);
    for (const names of inside(scene, 220))
      for (const name of names) expect(name).toMatch(/^A product with.*…$/);
    expect(plotOf(build({ marks: six, y: { room: 150 } }, 220, 260).scene).x).toBe(8 + 150);
  });

  it("give way to the plot before value axes do", () => {
    const rates = table({ v: [1, 6], rate: [0, 90_000] });
    const { scene } = build(
      {
        marks: [...six, line(rates, { x: "v", y: "rate", axis: "rate" })],
        y: { room: { max: 240 } },
        yAxes: [{ name: "rate", place: { side: "right" } }],
      },
      300,
      260,
    );
    expect(axesOf(scene).map(({ scale }) => scale)).toContain("rate");
    for (const { text, left } of namesOn(scene, "left")) {
      expect(text).toMatch(/^A.*…$/);
      expect(left).toBeGreaterThanOrEqual(8);
    }
    expect(plotOf(scene).width).toBeGreaterThanOrEqual(48);
  });

  /** Every panel's plot, and what each of its axes writes. */
  const read = (scene: Scene) =>
    scene.panels.map(({ plot, axes }) => ({
      plot,
      axes: Object.fromEntries(
        axes.map(({ scale, side, labelBoxes, ticks }) => [
          `${scale} ${side}`,
          labelBoxes?.map(({ text }) => text) ?? ticks.map(({ label }) => label),
        ]),
      ),
    }));
  /**
   * What a chart `width` px wide shows first and after each of `updates`,
   * having checked that both scenes after one are a new chart's of its rows.
   */
  const followed = (config: ChartConfig, width: number, updates: readonly (() => void)[]) => {
    const { model, scene } = build(config, width, 260);
    return [
      read(scene),
      ...updates.map((update) => {
        update();
        const anew = read(build(config, width, 260).scene);
        for (let redraw = 0; redraw < 2; redraw++)
          expect(read(model.scene(estimateText))).toEqual(anew);
        return anew;
      }),
    ];
  };
  /** Names between a share of 300 px and one of `whole`. */
  const middling = (k: number) => `A product number ${k + 1}`;
  const short = /^A product.*…$/;

  it("shorten where new rows crowd the plot, value axes kept, and grow as they leave it room", () => {
    const rates = table({ v: [1, 6], rate: [0, 2] });
    const upTo = (most: number) => () => rates.reset({ v: [1, 6], rate: [0, most] });
    const scenes = followed(
      {
        marks: [...six, line(rates, { x: "v", y: "rate", axis: "right" })],
        legend: false,
        y: { room: { max: 240 } },
      },
      350,
      [upTo(90_000), upTo(2)],
    );
    const [before, crowded, after] = scenes.map(([panel]) => panel!);
    expect(before!.axes["y left"]).toEqual(whole);
    for (const name of crowded!.axes["y left"]!) expect(name).toMatch(short);
    expect(crowded!.axes["yRight right"]).toContain("20,000");
    expect(after).toEqual(before);
  });

  it("do so where a longer end label along x crowds the plot, and stay whole where new ones fit", () => {
    const rows = table({ name: [...whole], v: [1, 2, 3, 4, 5, 6] });
    const to = (last: number, name = long) => {
      const names = Array.from({ length: 6 }, (_, k) => name(k));
      return () => rows.reset({ name: names, v: [1, 2, 3, 4, 5, last] });
    };
    const scenes = followed(
      { marks: [bar(rows, { x: "v", y: "name" })], y: { room: { max: 240 } } },
      300,
      [to(100), to(6), to(100, middling), to(6)],
    );
    const [before, crowded, after, fitting, last] = scenes.map(([panel]) => panel!);
    expect(before!.axes["y left"]).toEqual(whole);
    for (const name of crowded!.axes["y left"]!) expect(name).toMatch(short);
    expect(crowded!.plot.width).toBeGreaterThan(before!.plot.width + 100);
    expect(fitting!.axes["y left"]).toEqual(Array.from({ length: 6 }, (_, k) => middling(k)));
    for (const again of [after, last]) expect(again).toEqual(before);
  });

  it.each([
    ["facets", 650, whole],
    ["subplots", 670, whole],
    // Shortened from the start, where names that fit replace them.
    ["subplots", 560, undefined],
  ] as const)("do so between the columns of %s %d px wide", (kind, width, first) => {
    const data = (most: number, name = long) => ({
      name: Array.from({ length: 8 }, (_, k) => name(k >> 1)),
      region: Array.from({ length: 8 }, (_, k) => "ab"[k % 2]!),
      v: [1, 2, 3, 4, 5, 6, 7, 8],
      rate: [0, 1, 0, 1, 2, 2, 1, most],
    });
    const rows = table(data(2));
    const marks = (panel?: string) => [
      bar(rows, { x: "v", y: "name", ...(panel && { panel }) }),
      line(rows, {
        x: "v",
        y: "rate",
        axis: kind === "facets" ? "rate" : "right",
        ...(panel && { panel }),
      }),
    ];
    const scenes = followed(
      {
        legend: false,
        y: { room: { max: 240 }, ...(kind === "facets" && { repeat: "all" }) },
        ...(kind === "facets"
          ? {
              marks: marks(),
              facet: facet("region", { columns: 2, header: false }),
              yAxes: [{ name: "rate", place: { side: "right" } }],
            }
          : {
              marks: ["a", "b"].flatMap((panel) => marks(panel)),
              panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
            }),
      },
      width,
      [data(90_000), data(90_000, middling), data(2)].map((next) => () => rows.reset(next)),
    );
    const names = scenes.map((panels) => panels.map(({ axes }) => axes["y left"]!));
    for (const written of first ? [names[1]!] : [names[0]!, names[1]!])
      for (const name of written.flat()) expect(name).toMatch(short);
    if (first) for (const written of names[0]!) expect(written).toEqual(first.slice(0, 4));
    for (const written of names[2]!) expect(written).toEqual([0, 1, 2, 3].map(middling));
    expect(scenes[3]).toEqual(scenes[0]);
    // No value axis gives way to names that could shorten, or fit whole.
    const axes = scenes.map((panels) => panels.map((panel) => Object.keys(panel.axes)));
    for (const drawn of first ? axes : [axes[2]!]) expect(drawn).toEqual(axes[0]);
  });

  it("fit in the first scene that has room for them", () => {
    // Whole names of either length are wider than their share, so the margin
    // the longer ones leave is what would crowd the shorter ones' plot.
    const rows = table({ name: [...whole], v: [1, 2, 3, 4, 5, 6] });
    const names = Array.from({ length: 6 }, (_, k) => middling(k));
    const [, fitting] = followed(
      { marks: [bar(rows, { x: "v", y: "name" })], y: { room: { max: 240 } } },
      300,
      [() => rows.reset({ name: names, v: [1, 2, 3, 4, 5, 100] })],
    );
    expect(fitting![0]!.axes["y left"]).toEqual(names);
  });

  it("fit in subplots as they shorten no more, beside their value axes", () => {
    const data = (name: (k: number) => string, most: number) => ({
      name: Array.from({ length: 4 }, (_, k) => name(k)),
      v: [1, 2, 3, 4],
      rate: [0, 1, 2, most],
    });
    const rows = table(data(long, 2));
    const [before, fitting] = followed(
      {
        marks: ["a", "b"].flatMap((panel) => [
          bar(rows, { x: "v", y: "name", panel }),
          line(rows, { x: "v", y: "rate", axis: "right", panel }),
        ]),
        panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
        legend: false,
        y: { room: { max: 240 } },
      },
      560,
      [() => rows.reset(data(middling, 90_000))],
    );
    for (const { axes } of before!) for (const name of axes["y left"]!) expect(name).toMatch(short);
    for (const { axes } of fitting!) {
      expect(axes["y left"]).toEqual([0, 1, 2, 3].map(middling));
      expect(axes["yRight right"]).toContain("80,000");
    }
  });

  it("take their room with them as a facet's panel goes", () => {
    const regions = (keys: string) => ({
      name: [...keys].flatMap((key) =>
        Array.from({ length: 4 }, (_, k) => (key === "c" ? long(k) : `Item ${k}`)),
      ),
      region: [...keys].flatMap((key) => Array.from({ length: 4 }, () => key)),
      v: [...keys].flatMap(() => [1, 2, 3, 4]),
    });
    const rows = table(regions("ab"));
    const [before, three, after] = followed(
      {
        marks: [bar(rows, { x: "v", y: "name" })],
        facet: facet("region", { columns: 2, header: false, gap: 0 }),
        x: { show: false },
        legend: false,
        y: { repeat: "all", room: { max: 240 } },
      },
      390,
      ["abc", "ab"].map((keys) => () => rows.reset(regions(keys))),
    );
    expect(three).toHaveLength(3);
    expect(after).toEqual(before);
    expect(after![0]!.plot.width).toBeGreaterThan(three![0]!.plot.width + 50);
  });

  /** The plot's sides in a chart's first scene and after each of `appends`, and what its axes say. */
  const streamed = (config: ChartConfig, width: number, appends: readonly (() => void)[]) => {
    const { model, scene } = build({ legend: false, ...config }, width, 260);
    const shown = (of: Scene) => {
      const [{ plot, axes }] = read(of) as [ReturnType<typeof read>[number]];
      return { sides: [plot.x, plot.x + plot.width], names: axes["y left"], axes };
    };
    return [
      shown(scene),
      ...appends.map((append) => {
        append();
        return shown(model.scene(estimateText));
      }),
    ];
  };

  it.each([
    [240, 390, 51],
    // Narrower than their share.
    [40, 390, 48],
    // With no room for a plot of 48 px beside the widest, and nothing to give way.
    [240, 100, 51],
  ])(
    "keep the widest margin as short ones pass in a stream, in a room of up to %d px of %d",
    (max, width, x) => {
      const rows = table({ name: ["a", "b"], v: [1, 2] }, { maxRows: 2 });
      const passing = ["WIDE", "a", "b", "WIDE", "a", "b"];
      const [first, ...later] = streamed(
        { marks: [bar(rows, { x: "v", y: "name" })], x: { show: false }, y: { room: { max } } },
        width,
        passing.map((name) => () => rows.append({ name: [name], v: [1] })),
      );
      expect(first!.sides).toEqual([24, width - 12]);
      for (const { sides } of later) expect(sides).toEqual([x, width - 12]);
    },
  );

  it.each([
    ["short", ["a", "b"], 390],
    ["whole", whole, 390],
    ["shortened", whole, 300],
  ] as const)("keep the margins a value axis streams in beside %s names", (_, name, width) => {
    const bars = table({ name: [...name], v: name.map((_, k) => k + 1) });
    const rates = table({ v: [1, 6], rate: [0, 200] }, { maxRows: 2 });
    const [first, ...later] = streamed(
      {
        marks: [
          bar(bars, { x: "v", y: "name" }),
          line(rates, { x: "v", y: "rate", axis: "right" }),
        ],
        y: { room: { max: 240 } },
      },
      width,
      [90_000, 200, 90_000, 200].map((n) => () => rates.append({ v: [1, 6], rate: [0, n] })),
    );
    expect(later[0]!.sides[1]).toBeLessThan(first!.sides[1]!);
    for (const { sides, names } of later) {
      expect(sides).toEqual(later[0]!.sides);
      expect(names).toEqual(first!.names);
    }
  });

  it.each([
    [390, 240],
    // Shortened, to their share.
    [220, 80],
  ])(
    "hold their room in a stream of long ones and short, and give it back with its table's rows, in %d px",
    (width, x) => {
      const rows = table({ name: ["a", "b"], v: [1, 2] }, { maxRows: 2 });
      const passing = [long(0), "b", long(1), "b", "WIDE"];
      const scenes = streamed(
        {
          marks: [bar(rows, { x: "v", y: "name" })],
          x: { show: false },
          y: { room: { max: 240 } },
        },
        width,
        [
          ...passing.map((name) => () => rows.append({ name: ["a", name], v: [1, 2] })),
          () => rows.reset({ name: ["a", "b"], v: [1, 2] }),
        ],
      );
      expect(scenes.map(({ sides }) => sides[0])).toEqual([24, x, x, x, x, x, 24]);
    },
  );

  it.each([
    // What the right axis' labels take would leave the plot 26 px beside the room held.
    ["beside a value axis", { axis: "right" }, 330],
    ["with nothing to give way", undefined, 300],
  ] as const)("give their room back where it would crowd a plot, %s", (_, rate, width) => {
    const rows = table({ name: ["a", "b"], v: [1, 2], rate: [0, 2] }, { maxRows: 2 });
    const next = (name: string, most: number) => () =>
      rows.append({ name: ["a", name], v: [1, rate ? 2 : most], rate: [0, most] });
    const scenes = streamed(
      {
        marks: [
          bar(rows, { x: "v", y: "name" }),
          ...(rate ? [line(rows, { x: "v", y: "rate", ...rate })] : []),
        ],
        y: { room: { max: 240 } },
      },
      width,
      [next(long(0), 2), next("b", 2), next("b", 90_000), next("b", 2)],
    );
    expect(scenes.map(({ sides }) => sides[0])).toEqual([24, 240, 240, 24, 24]);
    if (rate) for (const { axes } of scenes) expect(axes).toHaveProperty("yRight right");
  });

  it("have no value axis give way to margins kept from rows gone by", () => {
    const rows = table({ name: ["a", "b"], v: [1, 2], rate: [0, 90_000] }, { maxRows: 2 });
    const next = (names: readonly string[]) => () =>
      rows.append({ name: [...names], v: [1, 2], rate: [0, 2] });
    // On the model's own axes, and on listed ones.
    for (const room of [undefined, { max: 240 }]) {
      rows.reset({ name: ["a", "b"], v: [1, 2], rate: [0, 90_000] });
      const [first, , last] = streamed(
        {
          marks: [
            bar(rows, { x: "v", y: "name" }),
            line(rows, { x: "v", y: "rate", axis: "right" }),
          ],
          x: { show: false },
          ...(room && { y: { room } }),
        },
        150,
        [next(["a", "b"]), next(["Longer", "Longer 2"])],
      );
      for (const { axes } of [first!, last!]) expect(axes).toHaveProperty("yRight right");
    }
  });

  it("leave margins grown as the view moves, and shorten in none it leaves room", () => {
    const rows = table({ name: [...whole], v: [1, 2, 3, 4, 5, 6], rate: [0, 1, 2, 3, 4, 90_000] });
    const { model, scene } = build(
      {
        marks: [bar(rows, { x: "v", y: "name" }), line(rows, { x: "v", y: "rate", axis: "right" })],
        legend: false,
        y: { room: { max: 240 } },
      },
      390,
      260,
    );
    const names = (of: Scene) => namesOn(of, "left").map(({ text }) => text);
    const end = (of: Scene) => plotOf(of).x + plotOf(of).width;
    expect(names(scene)).toEqual(whole);
    const zoom = (x: [number, number] | null) => {
      model.applyViews(model.viewChanges({ x }));
      return model.scene(estimateText);
    };
    const near = zoom([0, 4]);
    expect(names(near)).toEqual(whole);
    expect(end(near)).toBe(end(scene));
  });

  it("take none of the room inside the plot, and are whole where overlap is given", () => {
    const written = (labels: { overlap?: "show" }, room?: number) => {
      const guide = { scale: "y", labels: { inside: true, ...labels }, ...(room && { room }) };
      const scene = chart({ guides: [axis(guide as Parameters<typeof axis>[0])] });
      return { x: plotOf(scene).x, names: namesOn(scene, "left").map(({ text }) => text) };
    };
    expect(written({})).toEqual({ x: 8, names: drawn });
    expect(written({}, 60)).toEqual({ x: 68, names: drawn });
    expect(written({ overlap: "show" })).toEqual({ x: 8, names: whole });
    expect(written({ overlap: "show" }, 60)).toEqual({ x: 68, names: whole });
  });

  /** Four bars in each of two plots side by side, their names ending with `end`. */
  const twoPlots = (kind: "facets" | "subplots", end = ""): ChartConfig => {
    const rows = table({
      name: Array.from({ length: 8 }, (_, k) => `${long(k % 4)}${end}`),
      region: Array.from({ length: 8 }, (_, k) => (k < 4 ? "north" : "south")),
      v: [4, 3, 2, 1, 5, 6, 7, 8],
    });
    return kind === "facets"
      ? {
          marks: [bar(rows, { x: "v", y: "name" })],
          facet: facet("region", { columns: 2, header: false }),
          y: { repeat: "all" },
        }
      : {
          marks: ["a", "b"].map((panel) => bar(rows, { x: "v", y: "name", panel })),
          panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
        };
  };
  /** The left margin, the gap between two plots, and what of it the second's names leave free. */
  const between = (config: ChartConfig) => {
    const { scene } = build(config, 800, 260);
    const [first, second] = scene.panels.map(({ plot }) => plot);
    const end = first!.x + first!.width;
    const names = scene.panels[1]!.axes.find(({ side }) => side === "left")!.labelBoxes!;
    return {
      margin: first!.x - 8,
      gap: second!.x - end,
      free: Math.min(...names.map(({ box }) => box.x)) - end,
    };
  };

  it.each(["facets", "subplots"] as const)(
    "have between the columns of %s the room they have in the margin",
    (kind) => {
      for (const room of [100, 230, 300]) {
        const { margin, gap, free } = between({
          ...twoPlots(kind),
          guides: [axis({ scale: "y", room, labels: { overlap: "show" } })],
        });
        expect(margin).toBe(room);
        // With 8 to 16 px of whitespace past it.
        expect(gap).toBeGreaterThanOrEqual(room + 8);
        expect(gap).toBeLessThanOrEqual(room + 16);
        expect(free).toBeGreaterThanOrEqual(8);
      }
      // Names wider than the share of the chart's width push the columns apart.
      const { margin, gap, free } = between({
        ...twoPlots(kind, ", in every color"),
        guides: [axis({ scale: "y", room: { max: 400 } })],
      });
      expect(margin).toBeGreaterThan(800 * 0.3 + 40);
      expect(gap).toBeGreaterThan(margin);
      expect(free).toBeGreaterThanOrEqual(8);
    },
  );

  it("keep their share where a room's most would crowd two plots side by side", () => {
    const y = { repeat: "all", room: { max: 240 } } as const;
    const { scene } = build({ ...twoPlots("facets"), y }, 390, 260);
    for (const names of inside(scene, 390)) for (const name of names) expect(name).toMatch(/…$/);
    const alone = build({ ...twoPlots("facets"), y: { repeat: "all" } }, 390, 260).scene;
    expect(scene.panels.map(({ plot }) => plot)).toEqual(alone.panels.map(({ plot }) => plot));
  });

  /** A chart laid out by a compiler that fails after 20 placements, where one has no end. */
  const bounded = (config: ChartConfig, width: number) => {
    let placements = 0;
    const counting: GuideCompiler = {
      compile: (of) => {
        const compiled = guides.compile(of);
        const axes = compiled.axes!;
        const { beside } = axes;
        const counted: typeof beside = (...args) => {
          if (++placements > 20) throw new Error("still placing the plots");
          return beside.call(axes, ...args);
        };
        Object.assign(axes, { beside: counted });
        return compiled;
      },
    };
    const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config }, undefined, [
      counting,
    ]);
    model.setSize(width, 260, 1);
    return model.scene(estimateText);
  };

  it.each([
    [40, 60],
    // A share of 48 px, and 8 px between names and the plot: the names are 47 px at most.
    [55, 45],
    [56, 45],
    [57, 45],
    [240, 45],
  ])("give way once in a plot too narrow at a room's most of %d px", (max, width) => {
    const scene = bounded({ marks: six, y: { room: { max } } }, 120);
    expect(plotOf(scene).width).toBe(width);
    for (const { text } of namesOn(scene, "left")) expect(text).toMatch(/^A pr.*…$/);
  });

  it.each([
    ["", 146, [55, 56, 57], 48],
    [" and titles", 200, [67, 68, 69], 53],
  ] as const)(
    "take of a room what they are written in, beside a value axis%s",
    (titled, width, rooms, plot) => {
      const rates = table({ v: [1, 6], rate: [0, 2] });
      for (const max of rooms) {
        const { model, scene } = build(
          {
            marks: [...six, line(rates, { x: "v", y: "rate", axis: "right" })],
            legend: false,
            y: { room: { max }, ...(titled && { title: "Product" }) },
            ...(titled && { yRight: { title: "Rate" } }),
          },
          width,
          260,
        );
        expect(sideOf(scene, "right")).toBeDefined();
        expect(plotOf(scene).width).toBe(plot);
        expect(model.omissionText(true)).toEqual([]);
      }
    },
  );

  it.each([
    ["a halo", { halo: { color: "#fff", width: 4 } }, 147],
    [
      "an outlined box",
      { background: { fill: "#eee", stroke: "#000", strokeWidth: 4 }, padding: 2 },
      151,
    ],
  ] as const)("shorten before a value axis goes, in %s too", (_, tickLabel, width) => {
    const rates = table({ v: [1, 6], rate: [0, 2] });
    const { scene } = build(
      {
        marks: [...bars(["Running", "b"]), line(rates, { x: "v", y: "rate", axis: "right" })],
        legend: false,
        y: { room: { max: 240 }, style: { tickLabel } },
      },
      width,
      260,
    );
    expect(sideOf(scene, "right")).toBeDefined();
    expect(namesOn(scene, "left").map(({ text }) => text)).toContain("Runni…");
    expect(plotOf(scene).width).toBe(54);
  });

  it("give way once in facets no width of theirs gives room", () => {
    const facets = (max: number, width: number) =>
      bounded(
        {
          marks: [
            bar(
              table({
                name: [...whole, ...whole, ...whole],
                region: Array.from({ length: 18 }, (_, k) => "abc"[Math.floor(k / 6)]!),
                v: Array.from({ length: 18 }, (_, k) => k + 1),
              }),
              { x: "v", y: "name" },
            ),
          ],
          facet: facet("region", { columns: 3, header: false, gap: 0 }),
          x: { show: false },
          legend: false,
          y: { repeat: "all", room: { max } },
        },
        width,
      );
    const widths = (scene: Scene) => scene.panels.map(({ plot }) => plot.width);
    expect(widths(facets(100, 390))).toEqual([18, 18, 18]);
    // At a room's most of their share of 180 px and the 8 beside it, and past it.
    for (const max of [188, 189]) expect(widths(facets(max, 600))).toEqual([9, 9, 9]);
    // Narrower still, the panels fit no way they are written.
    for (const max of [60, 100]) expect(() => facets(max, 200)).toThrow("do not fit a 200×260");
  });

  it.each([
    [665, 56],
    // Shortened where they would crowd the plots, before the value axis gives way.
    [520, 58.5],
  ])("have every value axis beside two plots that fit them in %d px", (width, plotWidth) => {
    const names = whole.slice(0, 4);
    const rows = table({
      name: [...names, ...names],
      region: Array.from({ length: 8 }, (_, k) => (k < 4 ? "north" : "south")),
      v: [4, 3, 2, 1, 5, 6, 7, 8],
      rate: [10, 20, 30, 40, 10, 20, 30, 40],
    });
    const { model, scene } = build(
      {
        marks: [bar(rows, { x: "v", y: "name" }), line(rows, { x: "v", y: "rate", axis: "rate" })],
        facet: facet("region", { columns: 2, header: false, gap: 0 }),
        x: { show: false },
        legend: false,
        y: { repeat: "all", title: "Product", room: { max: 240 } },
        yAxes: [{ name: "rate", place: { side: "right" } }],
      },
      width,
      260,
    );
    for (const written of inside(scene, width).slice(0, 2))
      if (width > 600) expect(written).toEqual(names);
      else for (const name of written) expect(name).toMatch(/^A product.*…$/);
    expect(scene.panels.map(({ plot }) => plot.width)).toEqual([plotWidth, plotWidth]);
    expect(scene.panels[1]!.axes.map(({ scale }) => scale)).toContain("rate");
    expect(model.omissionText(true)).toEqual([]);
  });

  it("grow in the first of two plots though they would not fit between them", () => {
    const rows = table({
      name: [...whole.slice(0, 4), "a", "b", "c", "d"],
      region: Array.from({ length: 8 }, (_, k) => (k < 4 ? "north" : "south")),
      v: [1, 2, 3, 4, 1, 2, 3, 4],
    });
    const scene = chart({
      marks: [bar(rows, { x: "v", y: "name" })],
      facet: facet("region", { columns: 2, header: false, gap: 0 }),
      x: { show: false },
      legend: false,
      y: { scope: "panel", repeat: "all", room: { max: 240 } },
    });
    const [first, second] = read(scene);
    expect(first!.axes["y left"]).toEqual(whole.slice(0, 4));
    expect([first, second].map((panel) => [panel!.plot.x, panel!.plot.width])).toEqual([
      [240, 57],
      [240 + 57 + 24, 57],
    ]);
  });

  /** Bars of `names` in each of `count` facets, in `columns` with nothing around them but their y axis. */
  const facetsOf = (names: readonly string[], count: number, columns = count): ChartConfig => ({
    marks: [
      bar(
        table({
          name: Array.from({ length: count }, () => names).flat(),
          region: Array.from({ length: count }, (_, k) => names.map(() => "abcdef"[k]!)).flat(),
          v: Array.from({ length: count }, () => names.map((_, k) => k + 1)).flat(),
        }),
        { x: "v", y: "name" },
      ),
    ],
    facet: facet("region", { columns, header: false }),
    x: { show: false },
    legend: false,
  });
  /** Each plot, and what of the gap before the second one its labels take. */
  const gapsOf = (config: ChartConfig, width: number) => {
    const { model, scene } = build(config, width, 260);
    const [first, second] = scene.panels;
    const end = first!.plot.x + first!.plot.width;
    return {
      model,
      scene,
      plots: scene.panels.map(({ plot }) => [plot.x, plot.width]),
      free: Math.min(...namesOn(scene, "left", 1).map(({ left }) => left)) - end,
      gap: second!.plot.x - end,
      names: namesOn(scene, "left", 1).map(({ text }) => text),
    };
  };

  it("take between facets only what they need of a room that leaves the plots no space", () => {
    const short = ["a", "b", "c", "d"];
    const y = { repeat: "all", room: 90 } as const;
    // Panels that would be refused, for the room's sake or their x labels'.
    for (const [width, x] of [
      [160, { show: false }],
      [240, undefined],
    ] as const) {
      const { plots, free, names } = gapsOf({ ...facetsOf(short, 2), x, y }, width);
      expect(plots[0]![0]).toBe(98);
      expect(plots[0]![1]).toBeGreaterThan(10);
      expect(names).toEqual(short);
      expect(free).toBeGreaterThanOrEqual(8);
    }
    // Long ones keep to their share of the width there, and off the plot before them.
    const long = gapsOf({ ...facetsOf(whole, 2), y: { repeat: "all", room: 160 } }, 390);
    expect(long.plots).toEqual([
      [168, 39],
      [339, 39],
    ]);
    expect(long.free).toBeGreaterThanOrEqual(8);
    // The names of every panel alike, the outer ones too.
    expect(namesOn(long.scene, "left", 0).map(({ text }) => text)).toEqual(long.names);
    // Where there is space for it, the room is whole.
    expect(gapsOf({ ...facetsOf(short, 2), y }, 390).gap).toBe(98);
  });

  it("take no value axis' place for the least room between facets", () => {
    const rows = table({ v: [1, 2, 1, 2], n: [1, 2, 3, 4], region: ["p", "p", "q", "q"] });
    const { model, plots } = gapsOf(
      {
        ...facetsOf([], 2),
        marks: [line(rows, { x: "v", y: "n" })],
        y: { repeat: "all", room: { min: 120 } },
      },
      330,
    );
    expect(plots.map(([, width]) => width)).toEqual([77.5, 77.5]);
    expect(model.omissionText(true)).toEqual([]);
  });

  it.each([
    ["left", 170, 178],
    ["right", 174, 182],
  ] as const)(
    "leave the whitespace beside a facet's plots where it would cost the axis on the %s",
    (side, close, spaced) => {
      const rows = table({ v: [1, 2, 1, 2], n: [1, 2, 3, 4], region: ["p", "p", "q", "q"] });
      const at = (width: number) => {
        const { model, scene } = build(
          {
            ...facetsOf([], 2),
            marks: [line(rows, { x: "v", y: "n" })],
            y: { repeat: "all", place: { side } },
          },
          width,
          260,
        );
        const [first, second] = scene.panels.map(({ plot }) => plot);
        return {
          widths: [first!.width, second!.width],
          gap: second!.x - first!.x - first!.width,
          out: model.omissionText(true),
        };
      };
      expect(at(close)).toEqual({ widths: [48, 48], gap: 27, out: [] });
      expect(at(spaced)).toEqual({ widths: [48, 48], gap: 35, out: [] });
      expect(at(close - 1).out).toHaveLength(1);
    },
  );

  it("refuse no facets, whatever their font, ticks and lines ask past a plain axis' room", () => {
    const names = [0, 1, 2, 3].map(middling);
    const tall = axis({
      scale: "y",
      repeat: "all",
      room: 160,
      tick: { length: 12 },
      style: { tickLabel: { fontSize: 20 } },
    });
    const { plots } = gapsOf({ ...facetsOf(names, 3), y: { repeat: "all" }, guides: [tall] }, 510);
    for (const [, width] of plots) expect(width).toBeGreaterThan(1);
    // Three rows too short for labels of two lines.
    const lines = names.map((name) => `${name}\ncode`);
    const rows = build({ ...facetsOf(lines, 6, 2), y: { room: { max: 80 } } }, 300, 160).scene;
    expect(rows.panels).toHaveLength(6);
    for (const { plot } of rows.panels) expect(plot.y + plot.height).toBeLessThanOrEqual(160);
  });

  it.each([
    [212, 12],
    [206, 0],
  ])("are cut whole where all their lines leave subplots no space, %d px wide", (width, gap) => {
    const names = [0, 1, 2, 3].map((k) => `${middling(k)}\ncode ${k}`);
    const rows = table({ name: names, v: [1, 2, 3, 4] });
    const { scene } = build(
      {
        marks: ["a", "b"].map((panel) => bar(rows, { x: "v", y: "name", panel })),
        panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2, gap })),
        x: { show: false },
        guides: [
          axis({
            scale: "y",
            title: "Product",
            room: { max: 240 },
            style: { tickLabel: { fontSize: 20 } },
          }),
        ],
      },
      width,
      260,
    );
    const { x, width: size } = scene.panels[0]!.plot;
    for (const { text, left } of namesOn(scene, "left", 1)) {
      expect(text).toBe("A pr…");
      expect(left).toBeGreaterThanOrEqual(x + size);
    }
  });

  it("are refused rather than drawn over each other in the gap two subplots face across", () => {
    const rows = table({ name: ["WWWWWWii", "b"], v: [1, 2] });
    const facing = (width: number) =>
      build(
        {
          marks: ["a", "b"].map((panel) => bar(rows, { x: "v", y: "name", panel })),
          panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2, gap: 40 })),
          x: { show: false },
          guides: (["left", "right"] as const).map((side) =>
            axis({ scale: "y", place: { side }, repeat: "all", room: 90 }),
          ),
        },
        width,
        260,
      ).scene;
    expect(() => facing(420)).toThrow("needs at least");
    const scene = facing(440);
    const end = Math.max(...namesOn(scene, "right", 0).map(({ right }) => right));
    expect(end).toBeLessThanOrEqual(Math.min(...namesOn(scene, "left", 1).map(({ left }) => left)));
  });

  it("place facets again for want of space alone, never over another error", () => {
    let calls = 0;
    const failing: GuideCompiler = {
      compile: (config) => {
        const out = guideCompiler(GUIDE_KIT).compile(config);
        const { axes } = out;
        if (axes)
          Object.assign(axes, {
            ends: () => {
              if (calls++ === 0) throw new TypeError("a label that cannot be read");
              return undefined;
            },
          });
        return out;
      },
    };
    const config = { ...facetsOf(["a", "b"], 2), x: {}, y: { repeat: "all", room: 40 } } as const;
    const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config }, undefined, [
      failing,
    ]);
    model.setSize(390, 260, 1);
    expect(() => model.scene(estimateText)).toThrow("a label that cannot be read");
    expect(calls).toBe(1);
  });

  it("hold the gap a room gave way in as short ones pass in a stream", () => {
    const rows = table(
      { name: ["a", "a", "b", "b"], region: ["p", "q", "p", "q"], v: [1, 1, 2, 2] },
      { maxRows: 4 },
    );
    const { model } = build(
      {
        ...facetsOf([], 2),
        marks: [bar(rows, { x: "v", y: "name" })],
        y: { repeat: "all", room: 90 },
      },
      200,
      260,
    );
    const gaps = ["WIDE", "a", "b", "WIDE", "a", "b"].map((name) => {
      rows.append({ name: [name, name], region: ["p", "q"], v: [1, 1] });
      const [first, second] = model.scene(estimateText).panels.map(({ plot }) => plot);
      return second!.x - first!.x - first!.width;
    });
    expect(gaps[0]).toBeLessThan(90);
    expect(gaps).toEqual(gaps.map(() => gaps[0]));
  });

  it("take a gap between facets' columns only where a panel writes them beside another", () => {
    const rows = table({
      name: ["a", "b", "a", "b", "a", "b"],
      region: ["p", "p", "q", "q", "r", "r"],
      v: [1, 2, 3, 4, 5, 6],
      rate: [10, 20, 30, 40, 10, 20],
    });
    /** The gap between two columns of three facets, none given beyond what labels take. */
    const gapWith = (
      guide: Partial<Parameters<typeof axis>[0]>,
      repeat: "all" | "outer" = "all",
      rate = false,
    ) => {
      const { scene } = build(
        {
          marks: [
            bar(rows, { x: "v", y: "name" }),
            ...(rate ? [line(rows, { x: "v", y: "rate", axis: "right" })] : []),
          ],
          legend: false,
          facet: facet("region", { columns: 2, header: false, gap: 0 }),
          x: { show: false },
          y: { repeat },
          guides: [axis({ scale: "y", repeat, ...guide } as Parameters<typeof axis>[0])],
        },
        500,
        260,
      );
      const [first, second] = scene.panels.map(({ plot }) => plot);
      return second!.x - (first!.x + first!.width);
    };
    for (const guide of [{ labels: false }, { labels: { inside: true } }, { room: 0 }] as const)
      expect(gapWith(guide)).toBe(0);
    expect(gapWith({ room: 60 })).toBe(68);
    // On the right, the last row's one panel has no neighbor there.
    const place = { side: "right" } as const;
    expect(gapWith({ place, room: 140 }, "outer")).toBe(0);
    expect(gapWith({ place, room: 140 })).toBeGreaterThanOrEqual(140);
    // A value axis past the names of the outer panels takes none between them.
    for (const guide of [{ labels: false }, { labels: { inside: true } }, { room: 0 }] as const)
      expect(gapWith({ place, ...guide }, "all", true)).toBe(0);
    expect(gapWith({ place, room: 60 }, "all", true)).toBe(gapWith({ place, room: 60 }));
  });

  it.each([
    ["", undefined],
    [" over a titled x axis", { title: "Value" }],
    [" under a titled x axis", { title: "Value", place: { side: "top" } }],
  ] as const)("keep a title standing past them out of the next panel%s", (_, x) => {
    const rows = table({
      name: ["aa", "bb", "another region", "second region"],
      region: ["p", "p", "q", "q"],
      v: [1, 2, 3, 4],
      rate: [10, 20, 30, 40],
    });
    const { scene } = build(
      {
        marks: [bar(rows, { x: "v", y: "name" }), line(rows, { x: "v", y: "rate", axis: "right" })],
        facet: facet("region", { columns: 2, header: false, gap: 0 }),
        legend: false,
        x: x ?? { show: false },
        y: { scope: "panel", place: { side: "right" }, repeat: "all" },
        yRight: { repeat: "all", title: "Rate" },
      },
      700,
      260,
    );
    const [first, second] = scene.panels;
    const { title, labelBoxes, paints } = first!.axes.find(({ scale }) => scale === "yRight")!;
    const boxes = [...labelBoxes!, ...sideOf(scene, "right")!.labelBoxes!].map(({ box }) => box);
    // Turned a quarter, it takes its height across, past every label.
    const half = paints.title.lineHeight / 2;
    expect(title!.text).toBe("Rate");
    expect(title!.x - half).toBeGreaterThan(Math.max(...boxes.map((box) => box.x + box.width)));
    expect(title!.x + half).toBeLessThanOrEqual(second!.plot.x);
    // The gap holds no more than them, past the whitespace labels along x keep.
    expect(second!.plot.x - (title!.x + half)).toBeLessThanOrEqual(x ? 8 : 0.5);
  });

  /** How far apart consecutive names' boxes are down a side; under 0 where they meet. */
  const clear = (scene: Scene, side: "left" | "right") => {
    const boxes = sideOf(scene, side)!.labelBoxes!.map(({ box }) => box);
    return Math.min(...boxes.slice(1).map((box, k) => box.y - boxes[k]!.y - boxes[k]!.height));
  };

  it.each(["left", "right"] as const)(
    "on the %s stand apart, their lines and font counted",
    (side) => {
      const lines = bars(
        Array.from({ length: 10 }, (_, k) => `A product with a very long name\ncode ${k + 1}`),
      );
      const guide = { scale: "y", place: { side } } as const;
      const fixed = chart({ marks: lines, guides: [axis({ ...guide, room: 117 })] });
      expect(namesOn(fixed, side)[1]!.text).toMatch(/^A product.*…\ncode 3$/);
      expect(namesOn(fixed, side)).toHaveLength(5);
      expect(clear(fixed, side)).toBeGreaterThan(0);
      // Every one of them where asked for, meeting or not.
      const every = chart({
        marks: lines,
        guides: [axis({ ...guide, room: 117, labels: { overlap: "show" } })],
      });
      expect(namesOn(every, side)).toHaveLength(10);
      expect(clear(every, side)).toBeLessThan(0);
      // In an axis' own larger font, on the right as on the left.
      const large = chart({
        marks: bars(Array.from({ length: 10 }, (_, k) => `n${k}`)),
        guides: [axis({ ...guide, labels: { gap: 8 }, style: { tickLabel: { fontSize: 24 } } })],
      });
      expect(namesOn(large, side)).toHaveLength(5);
      expect(clear(large, side)).toBeGreaterThan(0);
    },
  );

  it("are all written where they stand apart, one of two lines among them", () => {
    const some = Array.from({ length: 7 }, (_, k) => (k === 3 ? "n3\nm3" : `n${k}`));
    const every = Array.from({ length: 7 }, (_, k) => `n${k}\nm${k}`);
    for (const names of [some, every])
      for (const guides of [[], [axis({ scale: "y", labels: { gap: 8 } })]]) {
        const scene = chart({ marks: bars(names), guides });
        expect(sideOf(scene, "left")!.ticks.map(({ label }) => label)).toEqual(names);
      }
    // In a larger font of the axis' own, too.
    const ten = Array.from({ length: 10 }, (_, k) => `n${k}`);
    const large = chart({
      marks: bars(ten),
      guides: [
        axis({ scale: "y", place: { side: "right" }, style: { tickLabel: { fontSize: 14 } } }),
      ],
    });
    expect(namesOn(large, "right").map(({ text }) => text)).toEqual(ten);
    expect(clear(large, "right")).toBeGreaterThan(0);
  });

  it.each(["left", "right"] as const)("on the %s meet none past a blank one", (side) => {
    const lines = ["\nb\nc\nd", "\nb\nc\nd"].map((more, k) => long(k) + more);
    const config = { marks: bars([lines[0]!, "", lines[1]!]) };
    const guide = { scale: "y", place: { side }, room: 117 } as const;
    const written = (labels?: { overlap: "hide" | "show" }) => {
      const guides = [axis({ ...guide, ...(labels && { labels }) })];
      return build({ ...config, guides }, 390, 120).scene;
    };
    expect(namesOn(written(), side)).toHaveLength(1);
    expect(namesOn(written(), side)).toEqual(namesOn(written({ overlap: "hide" }), side));
    expect(namesOn(written({ overlap: "show" }), side)).toHaveLength(2);
  });

  it("are kept beside a blank one, which takes no lines", () => {
    const names = ["a\nb\nc", "", "c", "d", "e", "f", "g"];
    for (const guides of [[], [axis({ scale: "y", labels: { gap: 8 } })]]) {
      const { scene } = build({ marks: bars(names), guides }, 390, 240);
      expect(sideOf(scene, "left")!.ticks.map(({ label }) => label)).toEqual(names);
    }
  });

  it("of two lines stand apart on the automatic axis too", () => {
    const lines = bars(Array.from({ length: 10 }, (_, k) => `n${k}\nm${k}`));
    const labels = sideOf(chart({ marks: lines }), "left")!.ticks.map(({ label }) => label);
    expect(labels).toEqual(["n0\nm0", "n2\nm2", "n4\nm4", "n6\nm6", "n8\nm8"]);
    expect(labels).toEqual(
      namesOn(
        chart({ marks: lines, guides: [axis({ scale: "y", labels: { gap: 8 } })] }),
        "left",
      ).map(({ text }) => text),
    );
    // So do those of one line in boxes taller than their bars are apart.
    const padding = { top: 6, bottom: 6, left: 4, right: 4 };
    const boxed = chart({
      marks: bars(Array.from({ length: 8 }, (_, k) => `n${k}`)),
      y: { style: { tickLabel: { background: { fill: "#eee" }, padding } } },
    });
    expect(sideOf(boxed, "left")!.ticks.map(({ label }) => label)).toEqual([
      "n0",
      "n2",
      "n4",
      "n6",
    ]);
  });
});

describe("a y axis' fixed room", () => {
  it("is kept before there is data, so the plot stays where it is when rows come", () => {
    const rows = table({ x: [0], v: [0] });
    rows.reset({ x: [], v: [] });
    for (const place of [undefined, { side: "right" }] as const) {
      const guides = [axis({ scale: "y", room: 60, ...(place && { place }) })];
      const marks = [line(rows, { x: "x", y: "v" })];
      const { model, scene } = build({ marks, x: { show: false }, guides });
      const empty = scene.panels[0]!.plot;
      rows.append({ x: [0, 1], v: [10, 2000] });
      const filled = model.scene(estimateText).panels[0]!.plot;
      expect(filled.x).toBe(empty.x);
      expect(filled.width).toBe(empty.width);
      rows.reset({ x: [], v: [] });
    }
  });
});

describe("short forms' place and room", () => {
  const svg = (config: Partial<ChartConfig>) =>
    renderSvg(build({ marks, ...config }).scene, { idPrefix: "a" });

  contractTest("axis.short-forms.place-room", () => {
    // Each short form lays out as the axis guide it stands for.
    expect(svg({ x: { place: { side: "top" }, room: 30 } })).toBe(
      svg({ guides: [axis({ scale: "x", place: { side: "top" }, room: 30 })] }),
    );
    expect(svg({ x: { room: 28 } })).toBe(svg({ guides: [axis({ scale: "x", room: 28 })] }));
    expect(svg({ y: { room: 48 } })).toBe(svg({ guides: [axis({ scale: "y", room: 48 })] }));
    expect(svg({ y: { place: { side: "right" } } })).toBe(
      svg({ guides: [axis({ scale: "y", place: { side: "right" } })] }),
    );
    // One axis: a short form's place lists no second one.
    const top = build({ marks, x: { place: { side: "top" } } }).scene;
    expect(
      axesOf(top)
        .map(({ side }) => side)
        .sort(),
    ).toEqual(["left", "top"]);
    // A guide of the scale takes the short form's room as it takes its other settings.
    expect(svg({ x: { room: 28 }, guides: [axis({ scale: "x", line: false })] })).toBe(
      svg({ guides: [axis({ scale: "x", line: false, room: 28 })] }),
    );
    // Its own room comes first.
    const own = build({ marks, x: { room: 60 }, guides: [axis({ scale: "x", room: 28 })] }).scene;
    const plot = own.panels[0]!.plot;
    expect(320 - 2 - (plot.y + plot.height)).toBe(28);
  });

  it("are refused where the axis cannot go, in the caller's spelling", () => {
    const refused = (config: object, message: string) =>
      expect(() => build({ marks, ...config } as ChartConfig)).toThrow(message);
    refused(
      { x: { place: { side: "left" } } },
      'chart x.place.side: an x axis goes on the top or the bottom; received "left"',
    );
    refused(
      { y: { place: { side: "top" } } },
      'chart y.place.side: a y axis goes on the left or the right; received "top"',
    );
    refused(
      { yRight: { place: { side: "left" } } },
      "chart yRight.place: the right y axis is on the right; drop place",
    );
    refused(
      { panels: panels([{ id: "a", x: { place: { side: "top" } } } as never]) },
      "chart panels[0].x.place: a panel's axes are on the chart's sides; give place on the chart's x",
    );
    refused(
      { x: { place: { side: "top" } }, guides: [axis({ scale: "x", place: { side: "top" } })] },
      "chart x.place: guides list an x axis on the top too; give its options in one of them",
    );
    refused(
      { x: { place: { side: "bottom" } }, guides: [axis({ scale: "x" })] },
      "chart x.place: guides list an x axis on the bottom too; give its options in one of them",
    );
    refused(
      { x: { room: { min: 40, max: 20 } } },
      "chart x.room: expected finite pixels of at least 0, or { min, max } with min no more than max; received { min: 40, max: 20 }",
    );
    refused(
      { panels: panels([{ id: "a", y: { room: -2 } }]) },
      "chart panels[0].y.room: expected finite pixels of at least 0",
    );
    // A short form has the default tick marks; a guide taking its room has its own.
    refused(
      { x: { room: 4 } },
      "chart x.room: its tick marks reach 5 px out from the plot, past the 4 px room; give a room of at least 5 px",
    );
    refused(
      { x: { room: 4 }, guides: [axis({ scale: "x", tick: { length: 6 } })] },
      "chart x.room: its tick marks reach 6 px out from the plot, past the 4 px room; give a room of at least 6 px, or shorter or inward tick marks",
    );
    // Specs say where, as the spec spells it.
    const spec = (options: object) => () =>
      validateSpec({ marks: [{ type: "line", x: "t", y: "v" }], ...options } as never);
    expect(spec({ x: { place: { side: "left" } } })).toThrow(
      'x.place.side: an x axis goes on the top or the bottom; received "left"',
    );
    expect(spec({ y: { place: { side: "top" } } })).toThrow(
      'y.place.side: a y axis goes on the left or the right; received "top"',
    );
    expect(spec({ yRight: { place: { side: "right" } } })).toThrow(
      "yRight.place: the right y axis is on the right; drop place",
    );
    expect(spec({ panels: [{ id: "a", x: { place: { side: "top" } } }] })).toThrow(
      "panels[0].x.place: a panel's axes are on the chart's sides; give place on the chart's x",
    );
    expect(
      spec({
        x: { place: { side: "top" } },
        guides: [{ type: "axis", scale: "x", place: { side: "top" } }],
      }),
    ).toThrow("x.place: guides list an x axis on the top too; give its options in one of them");
    expect(spec({ x: { room: { min: 40, max: 20 } } })).toThrow(
      "x.room: expected finite pixels of at least 0, or { min, max } with min no more than max; received { min: 40, max: 20 }",
    );
    expect(spec({ z: { room: 20 } })).toThrow(
      "z.room: a 3D chart's axes are drawn along its box; drop room",
    );
    expect(
      spec({ x: { place: { side: "top" }, room: 30 }, y: { room: { min: 20, max: 40 } } }),
    ).not.toThrow();
  });
});

describe("panels' least widths", () => {
  const ids = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}` }));
  const marksIn = ids.map(({ id }) => line(week, { x: "t", y: "v", panel: id }));
  const sides = { y: { show: false }, legend: false } as const;
  const panelled = { ...sides, marks: marksIn, panels: panels(ids, grid({ columns: 12 })) };
  const faceted = {
    ...sides,
    marks: [
      line(table({ t: ids.map((_, i) => i), v: ids.map(() => 1), id: ids.map(({ id }) => id) }), {
        x: "t",
        y: "v",
      }),
    ],
    facet: facet("id", { columns: 12, header: false }),
  };
  const widths = ({ model }: ReturnType<typeof build>) =>
    model.panels().map(({ plot }) => plot.width);

  it("keep room for x labels only where an axis writes them", () => {
    for (const config of [panelled, faceted]) {
      // Twelve plots in a row of 300 pixels: too narrow for x labels below each.
      expect(() => build({ ...config, x: { repeat: "all" } }, 300, 200)).toThrow(
        /px of width|do not fit/,
      );
      // An x axis without labels leaves each its share of the row.
      const bare = build(
        { ...config, x: { repeat: "all" }, guides: [axis({ scale: "x", labels: false })] },
        300,
        200,
      );
      expect(Math.max(...widths(bare))).toBeLessThan(48);
      // One above the plots writes labels there, which need the room too.
      expect(() =>
        build(
          { ...config, guides: [axis({ scale: "x", place: { side: "top" }, repeat: "all" })] },
          300,
          200,
        ),
      ).toThrow(/px of width|do not fit/);
    }
  });
});

describe("panels' least heights", () => {
  const ids = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}` }));
  const stacked = {
    marks: ids.map(({ id }) => line(week, { x: "t", y: "v", panel: id })),
    panels: panels(ids),
    x: { show: false },
    legend: false,
  } as const;
  const heights = ({ model }: ReturnType<typeof build>) =>
    model.panels().map(({ plot }) => plot.height);

  it("keep room for y labels only where an axis writes them, on either side", () => {
    // Twelve plots stacked in 200 pixels: too short for y labels beside each.
    expect(() => build(stacked, 600, 200)).toThrow(/px of height/);
    // A y axis without labels leaves each its share.
    const bare = build({ ...stacked, guides: [axis({ scale: "y", labels: false })] }, 600, 200);
    expect(Math.max(...heights(bare))).toBeLessThan(18);
    // Moved to the right, it writes labels there, which need the room too.
    expect(() =>
      build({ ...stacked, guides: [axis({ scale: "y", place: { side: "right" } })] }, 600, 200),
    ).toThrow(/px of height/);
  });

  it("count only the labels axes draw: on the right beside a row's last panel", () => {
    // Side by side sharing y, the axis on the right beside the second: the
    // first's large label style draws nothing there.
    const pair = {
      marks: [
        line(week, { x: "t", y: "v", panel: "a" }),
        line(week, { x: "t", y: "v", panel: "b" }),
      ],
      panels: panels(
        [{ id: "a", y: { style: { tickLabel: { fontSize: 80 } } } }, { id: "b" }],
        grid({ columns: 2 }),
      ),
      x: { show: false },
      y: { scope: "chart" },
      legend: false,
      guides: [axis({ scale: "y", place: { side: "right" } })],
    } as const;
    expect(heights(build(pair, 400, 80))).toEqual([70, 70]);
  });

  it("count no room for boxed labels an axis does not write", () => {
    const rows = table({ t: [0, 1, 0, 1], v: [0, 1, 0, 1], g: ["a", "a", "b", "b"] });
    const boxed = {
      marks: [line(rows, { x: "t", y: "v" })],
      facet: facet("g", { columns: 1, header: false }),
      x: { show: false },
      y: { style: { tickLabel: { fontSize: 80, background: { fill: "#eee" }, padding: 40 } } },
      legend: false,
      guides: [axis({ scale: "y", labels: false })],
    } as const;
    expect(Math.min(...heights(build(boxed, 400, 80)))).toBeGreaterThan(20);
  });

  const rows = table({ t: [0, 1, 0, 1], v: [0, 1, 0, 1], g: ["a", "a", "b", "b"] });

  it("count the layers that write labels, as each writes them", () => {
    // The major layer writes none; the base style a layer starts from is
    // large and boxed, the minor layer's own small and unpadded.
    const config = (fontSize: number): ChartConfig => ({
      marks: [line(rows, { x: "t", y: "v" })],
      facet: facet("g", { columns: 1, header: false }),
      x: { show: false },
      y: { style: { tickLabel: { fontSize, background: { fill: "#eee" }, padding: 40 } } },
      legend: false,
      guides: [
        axis({
          scale: "y",
          labels: false,
          layers: [{ id: "minor", ticks: 4, style: { tickLabel: { fontSize: 12, padding: 0 } } }],
        }),
      ],
    });
    expect(heights(build(config(80), 400, 160))).toEqual(heights(build(config(12), 400, 160)));
  });

  it("count a halo past a box's top and bottom padding only, on automatic and listed axes", () => {
    // 40 px of padding above and below, none beside: an 80 px halo stays
    // inside the box up and down.
    const padding = { top: 40, bottom: 40, left: 0, right: 0 };
    const plain = { background: { fill: "#eee" }, padding };
    const haloed = { ...plain, halo: { color: "#fff", width: 80 } };
    const side = (tickLabel: typeof plain, listed: boolean) =>
      build(
        {
          marks: [line(rows, { x: "t", y: "v" })],
          facet: facet("g", { columns: 2, header: false }),
          x: { show: false },
          legend: false,
          ...(listed
            ? { guides: [axis({ scale: "y", style: { tickLabel } })] }
            : { y: { style: { tickLabel } } }),
        },
        400,
        250,
      );
    for (const listed of [false, true])
      expect(heights(side(haloed, listed))).toEqual(heights(side(plain, listed)));
  });

  it("keep rows apart by y labels of several lines, as they are planned", () => {
    const DAY = 86_400_000;
    /** Each row's y labels: from the top of each one's first line to the bottom of its last. */
    const blocks = (config: ChartConfig, height: number) =>
      build(
        {
          facet: facet("g", { columns: 1, header: false, gap: 0 }),
          x: { show: false },
          legend: false,
          ...config,
        },
        400,
        height,
      ).scene.panels.map((panel) =>
        panel.axes
          .filter((guide) => guide.side === "left")
          .flatMap((guide) => guide.items)
          .flatMap((item) => {
            if (item.type !== "text" || !item.text) return [];
            const { y, text, paint } = item;
            const last = y + (lineCount(text) - 1) * paint.lineHeight;
            return [[y - paint.size / 2, last + paint.size / 2] as const];
          }),
      );
    /** How far apart the first row's lowest label and the second's highest are. */
    const apart = ([first, second]: ReturnType<typeof blocks>) =>
      Math.min(...second!.map(([top]) => top)) - Math.max(...first!.map(([, bottom]) => bottom));
    // Dates of three lines at the plots' ends.
    const dates = table({
      t: time([0, 10 * DAY, 0, 10 * DAY]),
      v: [0, 1, 0, 1],
      g: ["a", "a", "b", "b"],
    });
    const atEnds = blocks(
      {
        marks: [line(dates, { x: "v", y: "t" })],
        guides: [
          axis({
            scale: "y",
            labels: false,
            layers: [{ id: "dates", ticks: 2, format: { time: "%b\n%-d\n%Y" } }],
          }),
        ],
      },
      300,
    );
    expect(atEnds[0]!.some(([top, bottom]) => bottom - top > 30)).toBe(true);
    expect(apart(atEnds)).toBeGreaterThanOrEqual(-0.5);
    // Five lines at ticks inside the plots, which come nearer the plots'
    // ends as the rows move apart.
    const inside = blocks(
      {
        marks: [line(rows, { x: "t", y: "v" })],
        y: { domain: [0, 1] },
        guides: [
          axis({
            scale: "y",
            labels: false,
            layers: [
              { id: "notes", ticks: { values: [0.1, 0.9] }, format: (v) => `${v}\na\nb\nc\nd` },
            ],
          }),
        ],
      },
      400,
    );
    expect(apart(inside)).toBeGreaterThanOrEqual(-0.5);
    // A tall label in the middle of each plot, inside it: rows keep no more room.
    const middle = (text: string) =>
      heights(
        build(
          {
            marks: [line(rows, { x: "t", y: "v" })],
            facet: facet("g", { columns: 1, header: false, gap: 0 }),
            x: { show: false },
            y: { domain: [0, 1] },
            legend: false,
            guides: [
              axis({
                scale: "y",
                labels: false,
                layers: [{ id: "notes", ticks: { values: [0.5] }, format: () => text }],
              }),
            ],
          },
          400,
          180,
        ),
      );
    expect(middle("a\nb\nc\nd\ne")).toEqual(middle("a"));
    // Labels a fixed room leaves out reach nothing.
    const roomed = (text: string) =>
      heights(
        build(
          {
            marks: [line(rows, { x: "t", y: "v" })],
            facet: facet("g", { columns: 1, header: false, gap: 0 }),
            x: { show: false },
            y: { domain: [0, 1] },
            legend: false,
            guides: [
              axis({
                scale: "y",
                room: 12,
                labels: false,
                layers: [{ id: "notes", ticks: { values: [0, 1] }, format: () => text }],
              }),
            ],
          },
          400,
          180,
        ),
      );
    expect(roomed("long\nlong\nlong\nlong\nlong")).toEqual(roomed(""));
  });
});
