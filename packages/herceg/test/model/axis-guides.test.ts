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
});

describe("tick labels", () => {
  const names = table({
    name: ["Northern Hemisphere", "Southern Hemisphere", "Equatorial Belt", "Polar Regions"],
    v: [3, 5, 2, 4],
  });

  it("turn labels and keep room for them", () => {
    const at = (rotation: number) =>
      build(
        {
          marks: [bar(names, { x: "name", y: "v" })],
          guides: [axis({ scale: "x", labels: { rotation } })],
        },
        300,
      );
    const flat = at(0);
    const { scene } = at(-45);
    const labels = texts(sideOf(scene, "bottom"));
    expect(labels.length).toBe(4);
    for (const label of labels) {
      expect(label.angle).toBe(-45);
      expect(label.anchor).toBe("end");
    }
    expect(scene.panels[0]!.plot.height).toBeLessThan(flat.scene.panels[0]!.plot.height - 20);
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

  it("keep labels above the plot inside the chart's sides", () => {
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
    for (const label of drawn) expect(label).toMatch(/^A pro.*….*\d$/);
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

  it("stand in a fixed room, the plot at its edge", () => {
    for (const labels of [undefined, { overlap: "show" }, { overlap: "hide" }] as const)
      for (const room of [60, SHARE, 200]) {
        const listed = { scale: "y", room, ...(labels && { labels }) } as const;
        const scene = chart({ guides: [axis(listed)] });
        const { x } = plotOf(scene);
        // Past the chart's own 8 px.
        expect(x).toBe(8 + room);
        for (const { text, left, right } of namesOn(scene, "left")) {
          expect(text).toMatch(/^A.*….*\d$/);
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
      expect(text).toMatch(/^A product wit.*….*\d$/);
      expect(left).toBeGreaterThanOrEqual(8);
      expect(right - left).toBeGreaterThan(SHARE);
    }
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
      for (const names of narrow.sides)
        for (const text of names) expect(text).toMatch(/^A.*….*\d$/);
      // As wide as with the share alone.
      const alone = build({ marks: six, y: { title: "Product" }, ...config }, 220, 260).scene;
      expect(narrow.plot).toEqual(plotOf(alone));
      for (const names of at(720).sides) expect(names).toEqual(whole);
      expect(at(220)).toEqual(narrow);
    },
  );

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
      expect(text).toMatch(/^A.*….*\d$/);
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
  const short = /^A pro.*….*\d$/;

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
    const rows = table({
      name: ["a", "b", "a", "b"],
      region: ["a", "a", "b", "b"],
      v: [1, 2, 1, 2],
    });
    const config: ChartConfig = {
      locale: "en-US",
      timeZone: "UTC",
      marks: [bar(rows, { x: "v", y: "name" })],
      facet: facet("region", { columns: 2, header: false }),
      legend: false,
      y: { repeat: "all", room: 40 },
    };
    const model = new ChartModel(config, undefined, [failing]);
    model.setSize(390, 260, 1);
    expect(() => model.scene(estimateText)).toThrow("a label that cannot be read");
    expect(calls).toBe(1);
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
});
