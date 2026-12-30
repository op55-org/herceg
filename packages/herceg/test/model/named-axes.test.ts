// Value axes beyond y and yRight: the chart's `yAxes`, which marks name in
// their `axis`, each a scale of its own with its axis stacked outward on
// its side.
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { guideCompiler } from "../../src/guides/compile.ts";
import { axis as axisGuide } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { alignGroup, grid } from "../../src/layout.ts";
import { area } from "../../src/marks/area.ts";
import { bar } from "../../src/marks/bar.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { line } from "../../src/marks/line.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { GUIDE_KIT } from "../../src/model/guides.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { omissions } from "../../src/render/omissions.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { AxisGuide, LineGeometry, Scene } from "../../src/scene/scene.ts";
import { loadSpec } from "../../src/spec/load.ts";
import type { ChartSpec } from "../../src/spec/spec.ts";
import { cssFont } from "../../src/style/style.ts";
import fixture from "../fixtures/named-axes.json";
import { gridAt } from "../helpers/grid.ts";
import { positionOf } from "../helpers/keyboard.ts";

const guides = guideCompiler(GUIDE_KIT);

function build(config: ChartConfig, width = 640, height = 320) {
  const model = new ChartModel({ locale: "en-US", timeZone: "UTC", ...config }, undefined, [
    guides,
  ]);
  model.setSize(width, height, 1);
  return { model, scene: model.scene(estimateText) };
}

/** The value axes the model's last scene was too narrow for. */
const omittedAxes = (model: ChartModel) => model.omittedForRoom().omittedAxes ?? [];

const months = table({
  month: ["Jan", "Feb", "Mar", "Apr"],
  revenue: [48_200, 51_900, 47_300, 60_100],
  orders: [38, 41, 36, 52],
  rate: [0.021, 0.024, 0.019, 0.031],
});

/** Novi's chart: revenue in bars on y, orders on the right axis, and the rate on a third axis of its own. */
const novi = (extra: Partial<ChartConfig> = {}): ChartConfig => ({
  marks: [
    bar(months, { x: "month", y: "revenue" }),
    line(months, { x: "month", y: "orders", axis: "right" }),
    line(months, { x: "month", y: "rate", axis: "rate" }),
  ],
  yAxes: [{ name: "rate", place: { side: "right" } }],
  ...extra,
});

const axesOf = (scene: Scene, panel = 0) => scene.panels[panel]!.axes as AxisGuide[];
const axisOf = (scene: Scene, scale: string, panel = 0) =>
  axesOf(scene, panel).find((axis) => axis.scale === scale);

/** An axis along y's labels' and title's spans across, as drawn (estimated widths). */
function spans(axis: AxisGuide) {
  const out = axis.side === "right" ? 1 : -1;
  const { font: family, size, weight, italic } = axis.paints.label;
  const font = cssFont(family, size, weight, italic);
  const widest = Math.max(...axis.ticks.map(({ label }) => estimateText(label, font)));
  const near = axis.edge + out * axis.gap;
  const labels = [Math.min(near, near + out * widest), Math.max(near, near + out * widest)];
  const half = axis.paints.title.size / 2;
  const title = axis.title && [axis.title.x - half, axis.title.x + half];
  return { labels, title };
}

/** Pixels of `value` along y as `axis` places its ticks. */
function positionOn(axis: AxisGuide, value: number) {
  const [a, b] = [axis.ticks[0]!, axis.ticks.at(-1)!];
  return a.position + ((value - a.value) / (b.value - a.value)) * (b.position - a.position);
}

describe("named value axes", () => {
  it("give a third measure a scale and an axis of its own, stacked outward", () => {
    const { scene } = build(novi());
    const plot = scene.panels[0]!.plot;
    const y = axisOf(scene, "y")!;
    const orders = axisOf(scene, "yRight")!;
    const rate = axisOf(scene, "rate")!;
    // Three distinct domains.
    expect(y.ticks.at(-1)!.value).toBeGreaterThanOrEqual(60_100);
    expect(orders.ticks[0]!.value).toBeGreaterThan(30);
    expect(orders.ticks.at(-1)!.value).toBeLessThan(60);
    expect(rate.ticks[0]!.value).toBeLessThan(0.025);
    expect(rate.ticks.at(-1)!.value).toBeLessThan(0.05);
    // Each side's guides go outward from the plot in order, and their
    // labels and titles do not meet.
    expect(y.side).toBe("left");
    expect(orders.side).toBe("right");
    expect(rate.side).toBe("right");
    expect(y.edge).toBe(plot.x);
    expect(orders.edge).toBe(plot.x + plot.width);
    const [o, r] = [spans(orders), spans(rate)];
    expect(o.labels[1]!).toBeLessThan(o.title![0]!);
    expect(o.title![1]!).toBeLessThan(rate.edge);
    expect(rate.edge).toBeLessThanOrEqual(r.labels[0]!);
    expect(r.labels[1]!).toBeLessThan(r.title![0]!);
    expect(r.title![1]!).toBeLessThanOrEqual(640);
    // Titled by their one series, in its color.
    expect([y.title?.text, orders.title?.text, rate.title?.text]).toEqual([
      "revenue",
      "orders",
      "rate",
    ]);
    const [, ordersLine, rateLine] = scene.panels[0]!.marks as LineGeometry[];
    expect(orders.paints.label.color).toBe(ordersLine!.stroke);
    expect(rate.paints.title.color).toBe(rateLine!.stroke);
    // One grid, along y's ticks.
    expect(gridAt(scene.panels[0]!, "y")).toEqual(y.ticks.map(({ position }) => position));
    // The rate line spans the plot as its own axis places its values.
    const coords = rateLine!.path.coords;
    const ys = [0.021, 0.024, 0.019, 0.031].map((v) => positionOn(rate, v));
    for (const [k, at] of ys.entries()) expect(coords[2 * k + 1]).toBeCloseTo(at, 3);
    expect(Math.max(...ys) - Math.min(...ys)).toBeGreaterThan(plot.height * 0.6);
  });

  it("give way while data streams as a fresh chart does, and leave no room for an axis given way", () => {
    const streamed = () =>
      table({ month: ["Jan", "Feb", "Mar"], v: [1, 2, 3], rate: [0.2, 0.31, 0.12] });
    const config = (data: ReturnType<typeof streamed>, panel?: string) => [
      line(data, { x: "month", y: "v", ...(panel && { panel }) }),
      line(data, { x: "month", y: "rate", axis: "rate", ...(panel && { panel }) }),
    ];
    const huge = { v: [1e21, 2e21, 3e21] };
    // On the right, apart from y's labels, which grow on the left.
    const yAxes: ChartConfig["yAxes"] = [{ name: "rate", place: { side: "right" } }];
    const y = { format: { number: ".0f" } } as ChartConfig["y"];
    // One panel: a scene of the same size after the values widen y's labels.
    const data = streamed();
    const { model } = build({ marks: config(data), yAxes, y }, 260);
    expect(omittedAxes(model)).toEqual([]);
    data.replace(0, huge);
    const after = model.scene(estimateText);
    const fresh = streamed();
    fresh.replace(0, huge);
    const anew = build({ marks: config(fresh), yAxes, y }, 260);
    expect(omittedAxes(model)).toEqual(omittedAxes(anew.model));
    expect(after.panels[0]!.plot.width).toBe(anew.scene.panels[0]!.plot.width);
    expect(after.panels[0]!.plot.width).toBeGreaterThanOrEqual(48);
    // Subplots, whose cells kept the stacks' room.
    const subplots = (data: ReturnType<typeof streamed>) =>
      build(
        {
          panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
          marks: [...config(data, "a"), ...config(data, "b")],
          yAxes,
          y,
        },
        600,
      );
    const both = streamed();
    const streaming = subplots(both);
    expect(omittedAxes(streaming.model)).toEqual([]);
    both.replace(0, huge);
    const widened = streaming.model.scene(estimateText);
    const fresher = subplots(fresh);
    expect(omittedAxes(streaming.model)).toEqual(["rate"]);
    expect(widened.panels.map(({ plot }) => plot.width)).toEqual(
      fresher.scene.panels.map(({ plot }) => plot.width),
    );
  });

  it("stack y moved right beside yRight in canonical order, and y's mirror inside yRight", () => {
    const right = (guides: ChartConfig["guides"]) =>
      build(novi({ guides })).scene.panels[0]!.axes as AxisGuide[];
    const outward = (axes: AxisGuide[]) =>
      axes
        .filter(({ side }) => side === "right")
        .sort((a, b) => a.edge - b.edge)
        .map(({ scale }) => scale);
    const moved = right([axisGuide({ scale: "y", place: { side: "right" } })]);
    expect(outward(moved)).toEqual(["y", "yRight", "rate"]);
    expect(moved.some(({ side }) => side === "left")).toBe(false);
    // Each stays clear of the next, titled by its series.
    for (const [inner, outer] of [
      [moved[2]!, moved[1]!],
      [moved[1]!, moved[3]!],
    ]) {
      const { labels, title } = spans(inner!);
      expect(labels[1]!).toBeLessThan(title![0]!);
      expect(title![1]!).toBeLessThan(outer!.edge);
    }
    expect(moved.map(({ title }) => title?.text)).toEqual([undefined, "orders", "revenue", "rate"]);
    // A hidden moved y takes no place in the stack: yRight stands at the plot.
    const hidden = build(
      novi({ y: { show: false }, guides: [axisGuide({ scale: "y", place: { side: "right" } })] }),
    ).scene;
    const plot = hidden.panels[0]!.plot;
    expect(axisOf(hidden, "yRight")!.edge).toBe(plot.x + plot.width);
    // Facets with a y of each panel's own cannot stand it beside each row's last panel alone.
    const g = table({ t: [1, 2, 3, 4], v: [1, 2, 3, 4], w: [5, 6, 7, 8], g: ["a", "a", "b", "b"] });
    expect(() =>
      build({
        marks: [line(g, { x: "t", y: "v" }), line(g, { x: "t", y: "w", axis: "right" })],
        facet: facet("g", { columns: 2 }),
        y: { place: { side: "right" }, scope: "panel" },
      }),
    ).toThrow(/a y axis on the right stands beside each row's last panel/);
    const mirrored = right([
      axisGuide({ scale: "y" }),
      axisGuide({ scale: "y", place: { side: "right" } }),
    ]);
    expect(outward(mirrored)).toEqual(["y", "yRight", "rate"]);
    expect(mirrored.filter(({ scale }) => scale === "y").map(({ side }) => side)).toEqual([
      "left",
      "right",
    ]);
  });

  it("order two axes on one side as yAxes lists them", () => {
    const { scene } = build({
      marks: [
        bar(months, { x: "month", y: "revenue" }),
        line(months, { x: "month", y: "orders", axis: "orders" }),
        line(months, { x: "month", y: "rate", axis: "rate" }),
      ],
      yAxes: [
        { name: "orders", place: { side: "left" } },
        { name: "rate", place: { side: "left" } },
      ],
    });
    const edges = ["y", "orders", "rate"].map((scale) => axisOf(scene, scale)!.edge);
    expect(edges[0]).toBeGreaterThan(edges[1]!);
    expect(edges[1]).toBeGreaterThan(edges[2]!);
  });

  it("draw a 300 pixel card's three axes, and give the outer way in narrower charts", () => {
    const card = build(novi(), 300);
    expect(axisOf(card.scene, "rate")).toBeDefined();
    expect(card.scene.panels[0]!.plot.width).toBeGreaterThanOrEqual(48);
    expect(omittedAxes(card.model)).toEqual([]);
    // Narrower, the rate's axis gives way, said so; its scale stays.
    const narrow = build(novi({ omissionCaption: true }), 220);
    expect(axisOf(narrow.scene, "rate")).toBeUndefined();
    expect(axisOf(narrow.scene, "yRight")).toBeDefined();
    expect(omittedAxes(narrow.model)).toEqual(["rate"]);
    expect(narrow.model.omissionText()).toContain('Value axes omitted for width: "rate".');
    const [, , rateLine] = narrow.scene.panels[0]!.marks as LineGeometry[];
    expect(rateLine!.path.count).toBe(4);
    // Wide again, it comes back.
    narrow.model.setSize(640, 320, 1);
    const wide = narrow.model.scene(estimateText);
    expect(axisOf(wide, "rate")).toBeDefined();
    expect(omittedAxes(narrow.model)).toEqual([]);
  });

  describe("in an alignment group", () => {
    const pair = (large = false): ChartConfig => {
      const data = table({
        x: [1, 2, 3],
        a: large ? [1e6, 2e6, 3e6] : [1, 2, 3],
        b: large ? [4e6, 5e6, 6e6] : [10, 20, 30],
      });
      return {
        legend: false,
        y: { format: { number: ",.2f" } },
        yRight: { format: { number: ",.2f" } },
        marks: [line(data, { x: "x", y: "a" }), line(data, { x: "x", y: "b", axis: "right" })],
      };
    };

    it("keep both axes when neither margin can shrink", () => {
      const { model } = build({ ...pair(), omissionCaption: true }, 220, 200);
      model.alignFloors = [94, 94, 0, 0];
      const scene = model.scene(estimateText);
      expect(scene.panels[0]!.plot).toMatchObject({ x: 94, width: 32 });
      expect(model.aligned?.refused).toBeUndefined();
      expect(omittedAxes(model)).toEqual([]);
      expect(axesOf(scene).map(({ scale }) => scale)).toEqual(["x", "y", "yRight"]);
      expect(scene.guides.some((guide) => guide.kind === "caption")).toBe(false);
      expect(describeChart(model)).not.toContain("omitted for width");
    });

    it("honor vertical floors when the chart's own axes leave less than 10 px", () => {
      const { model } = build(pair(true), 190, 200);
      for (const floors of [
        [0, 0, 20, 40],
        [80, 10, 20, 40],
      ]) {
        model.alignFloors = floors;
        const scene = model.scene(estimateText);
        expect(model.aligned?.refused).toBeUndefined();
        expect(omittedAxes(model)).toEqual(["right"]);
        expect(scene.panels[0]!.plot).toMatchObject({ x: 94, y: 20, width: 84, height: 140 });
      }
    });

    const twoColumns = (scope: "chart" | "panel", show = false): ChartConfig => {
      const data = table({ x: [1, 2, 3], a: [1, 2, 3], b: [10, 20, 30] });
      return {
        panels: panels([{ id: "p" }, { id: "q" }], grid({ columns: 2 })),
        legend: false,
        x: { show },
        y: { scope, format: { number: ",.2f" } },
        yRight: { scope, format: { number: ",.2f" } },
        marks: [
          line(data, { x: "x", y: "a", panel: "*" }),
          line(data, { x: "x", y: "b", axis: "right", panel: "*" }),
        ],
      };
    };

    it("keep pinned outer labels but let labels between columns give way", () => {
      const shared = build(twoColumns("chart"), 280, 200).model;
      const own = build(twoColumns("panel"), 340, 200).model;
      for (const model of [shared, own]) {
        model.alignFloors = [94, 94, 0, 0];
        const scene = model.scene(estimateText);
        expect(model.aligned?.refused).toBeUndefined();
        expect(model.aligned?.drawn.slice(0, 2)).toEqual([94, 94]);
        expect(omittedAxes(model)).toEqual(model === shared ? [] : ["right"]);
        expect(scene.panels.map(({ plot }) => plot.width)).toEqual(
          model === shared ? [38, 38] : [51, 51],
        );
      }
      // With x labels each column requires 48 px. Even without floors the
      // panel layout can't place the plots until the right axes give way.
      const tight = build(twoColumns("panel", true), 240, 200).model;
      tight.alignFloors = [0, 0, 20, 40];
      const scene = tight.scene(estimateText);
      expect(tight.aligned?.refused).toBeUndefined();
      expect(omittedAxes(tight)).toEqual(["right"]);
      expect(scene.panels.map(({ plot }) => plot.y)).toEqual([20, 20]);
    });

    it("report the same axes in a refused PDF page as in its standalone exports", () => {
      const align = alignGroup("narrow-pages");
      const wide = { ...pair(), width: 640, height: 260, y: { room: 0 }, yRight: { room: 90 } };
      const narrow = { ...twoColumns("chart"), width: 170, height: 260 };
      const alone = renderToPDF(narrow, { report: true }).reports[0]!;
      expect(alone.omittedAxes).toEqual(["right"]);
      expect(renderToSVG(narrow, { report: true }).reports[0]).toEqual(alone);
      const pages = renderToPDF(
        [
          { ...wide, align },
          { ...narrow, align },
        ],
        { report: true },
      );
      expect(pages.reports[1]).toEqual(alone);
    });

    // Refused floors (190 px a side) and accepted ones (300 px on the left)
    // both narrow the subplot its legend wraps beside.
    it.each([
      [[190, 190, 0, 0], true],
      [[300, 0, 0, 0], false],
    ] as const)(
      "wrap a subplot's legend as the chart alone once floors %j go",
      (floors, refused) => {
        const data = table({ x: [1, 2, 3], ab: [1, 2, 3], cd: [10, 20, 30], ef: [2, 3, 4] });
        const { model, scene } = build(
          {
            panels: panels([{ id: "p" }, { id: "q" }], grid({ columns: 2 })),
            x: { show: false },
            y: { scope: "chart", format: { number: ",.2f" } },
            yRight: { scope: "chart", format: { number: ",.2f" } },
            legend: { place: { side: "top", scope: "panel", panel: "p" } },
            marks: [
              line(data, { x: "x", y: "ab", panel: "*" }),
              line(data, { x: "x", y: "cd", axis: "right", panel: "*" }),
              line(data, { x: "x", y: "ef", panel: "*" }),
            ],
          },
          400,
          300,
        );
        const heights = (s: Scene) => s.panels.map(({ plot }) => [plot.y, plot.height]);
        model.alignFloors = floors;
        for (let frame = 0; frame < 2; frame++) {
          const grouped = model.scene(estimateText);
          expect(model.aligned?.refused !== undefined).toBe(refused);
          if (refused) expect(heights(grouped)).toEqual(heights(scene));
        }
        model.alignFloors = undefined;
        expect(heights(model.scene(estimateText))).toEqual(heights(scene));
      },
    );
  });

  it("keep the caption and axes stable when the caption changes which ticks fit", () => {
    const data = table({ x: [1, 2], a: [0, 1001], b: [0.31, 0.41] });
    const options = {
      width: 110,
      height: 100,
      locale: "en-US",
      legend: false,
      omissionCaption: true,
      marks: [line(data, { x: "x", y: "a" }), line(data, { x: "x", y: "b", axis: "right" })],
    };
    const { model, scene } = build(options, options.width, options.height);
    for (let i = 0; i < 3; i++) {
      const next = model.scene(estimateText);
      expect(next.panels[0]!.plot).toEqual(scene.panels[0]!.plot);
      expect(axisOf(next, "yRight")).toBeUndefined();
      expect(next.guides.some((guide) => guide.kind === "caption")).toBe(true);
      expect(omittedAxes(model)).toEqual(["right"]);
    }
    const report = omissions(options);
    expect(report.omittedAxes).toEqual(["right"]);
    const svg = renderToSVG(options, { report: true });
    expect(svg.reports).toEqual([report]);
    expect(svg.output).toContain("Value axes omitted for width: &#34;right&#34;.");
  });

  it("clear the last axis omissions when a layout mark replaces the chart", () => {
    const { model } = build({ marks: [line(months, { x: "month", y: "revenue" })] }, 80);
    expect(omittedAxes(model)).toEqual(["left"]);
    model.update({
      marks: [geopoint(table({ lon: [1], lat: [2] }), { longitude: "lon", latitude: "lat" })],
    });
    model.scene(estimateText);
    expect(omittedAxes(model)).toEqual([]);
    expect(describeChart(model)).not.toContain("omitted for width");
  });

  it("refresh the live caption on resize while streaming counts are held", () => {
    const { model } = build(novi({ omissionCaption: true }));
    model.captionHold = 1000;
    const caption = (width: number) => {
      model.setSize(width, 400);
      return model.scene(estimateText).guides.some((guide) => guide.kind === "caption");
    };
    expect(caption(640)).toBe(false);
    expect(caption(120)).toBe(true);
    expect(caption(640)).toBe(false);
  });

  it("give way where x's end labels leave the plot too narrow, in one panel and in subplots", () => {
    const regions = table({
      region: ["North Atlantic coast", "Central plains", "Pacific northwest"],
      sales: [12, 18, 9],
      margin: [0.2, 0.31, 0.12],
    });
    const marks = (panel?: string) => [
      line(regions, { x: "region", y: "sales", ...(panel && { panel }) }),
      line(regions, { x: "region", y: "margin", axis: "margin", ...(panel && { panel }) }),
    ];
    const yAxes: ChartConfig["yAxes"] = [{ name: "margin", place: { side: "left" } }];
    // Names kept flat, whose ends reach furthest.
    const guides = [axisGuide({ scale: "x", labels: { overlap: "hide" } })];
    for (const width of [180, 200, 240]) {
      const { model, scene } = build({ marks: marks(), yAxes, guides }, width);
      const plot = scene.panels[0]!.plot.width;
      // Either the plot keeps its least width, or every axis that could give way has.
      if (plot < 48) expect(omittedAxes(model)).toEqual(["margin"]);
      if (omittedAxes(model).length === 0) expect(plot).toBeGreaterThanOrEqual(48);
    }
    const { model, scene } = build({ marks: marks(), yAxes, guides }, 180);
    expect(omittedAxes(model)).toEqual(["margin"]);
    expect(axisOf(scene, "margin")).toBeUndefined();
    // Two columns of subplots, each with its own margin axis.
    const config = {
      panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
      marks: [...marks("a"), ...marks("b")],
      yAxes,
      guides,
    };
    // Narrow, its cells could not hold the stacks: the margin axes give way before the layout fails.
    for (const [width, omitted] of [
      [240, ["margin"]],
      [320, ["margin"]],
      [360, []],
      [640, []],
    ] as const) {
      const { model, scene } = build(config, width);
      expect(omittedAxes(model)).toEqual(omitted);
      expect(Math.min(...scene.panels.map(({ plot }) => plot.width))).toBeGreaterThanOrEqual(48);
    }
  });

  it("give way in subplots and without declared axes, keeping horizontal bars as they are", () => {
    const config = {
      panels: panels([{ id: "a" }, { id: "b" }], grid({ columns: 2 })),
      marks: ["a", "b"].flatMap((panel) => [
        bar(months, { x: "month", y: "revenue", panel }),
        line(months, { x: "month", y: "orders", panel, axis: "right" }),
      ]),
    };
    const { model, scene } = build(config, 180);
    expect(omittedAxes(model)).toEqual(["right", "left"]);
    for (const panel of scene.panels) {
      expect(panel.plot.width).toBeGreaterThanOrEqual(48);
      expect(panel.axes.map((axis) => axis.scale)).toEqual(["x"]);
    }
    const tiny = build({ marks: [bar(months, { x: "month", y: "revenue" })] }, 40);
    expect(omittedAxes(tiny.model)).toEqual(["left"]);
    expect(tiny.scene.panels[0]!.plot.width).toBeLessThan(48);
    expect(
      omittedAxes(
        build({ marks: [bar(months, { y: "month", x: "revenue", orient: "y" })] }, 80).model,
      ),
    ).toEqual([]);
  });

  it("omit a moved or mirrored y axis under its mark's name", () => {
    const moved = axisGuide({ scale: "y", place: { side: "right" } });
    for (const guides of [[moved], [axisGuide({ scale: "y" }), moved]]) {
      const { model, scene } = build(novi({ guides }), 100);
      expect(omittedAxes(model)).toEqual(["rate", "right", "left"]);
      expect(axisOf(scene, "y")).toBeUndefined();
      expect(scene.panels[0]!.plot.width).toBeGreaterThanOrEqual(48);
    }
  });

  it("take a coordinate naming the axis a mark is on as on that axis", () => {
    const plain = build(novi());
    const named = build(
      novi({
        marks: [
          bar(months, { x: "month", y: "revenue" }),
          line(months, { x: "month", y: "orders", axis: "right" }),
          line(months, { x: "month", y: { field: "rate", scale: "rate" }, axis: "rate" }),
          rule({ y: { data: 0.025, scale: "rate" }, axis: "rate" }),
        ],
      }),
    );
    expect(axisOf(named.scene, "rate")!.ticks).toEqual(axisOf(plain.scene, "rate")!.ticks);
    const [, , drawn] = named.scene.panels[0]!.marks as LineGeometry[];
    const [, , given] = plain.scene.panels[0]!.marks as LineGeometry[];
    expect(drawn!.path.coords).toEqual(given!.path.coords);
  });

  it("title an axis as given, with none for an empty title, and by name with several series", () => {
    const titled = build(novi({ yAxes: [{ name: "rate", place: { side: "right" }, title: "%" }] }));
    expect(axisOf(titled.scene, "rate")!.title?.text).toBe("%");
    const untitled = build(
      novi({ yAxes: [{ name: "rate", place: { side: "right" }, title: "" }] }),
    );
    expect(axisOf(untitled.scene, "rate")!.title).toBeUndefined();
    // Two series on the rate's axis: its name, and the theme's ink.
    const two = build({
      marks: [
        bar(months, { x: "month", y: "revenue" }),
        line(months, { x: "month", y: "rate", axis: "rate" }),
        line(months, { x: "month", y: "orders", axis: "rate" }),
      ],
      yAxes: [{ name: "rate", place: { side: "right" } }],
    });
    const rate = axisOf(two.scene, "rate")!;
    expect(rate.title?.text).toBe("rate");
    const [, first] = two.scene.panels[0]!.marks as LineGeometry[];
    expect(rate.paints.label.color).not.toBe(first!.stroke);
    // A style of the chart's wins over the series' ink.
    const styled = build(
      novi({
        yAxes: [
          { name: "rate", place: { side: "right" }, style: { tickLabel: { color: "#123456" } } },
        ],
      }),
    );
    expect(axisOf(styled.scene, "rate")!.paints.label.color).toBe("#123456");
  });

  it("keep the theme's ink in contrast themes, themes coloring axis text, and color ramps", () => {
    const pale = (extra: Partial<ChartConfig>) =>
      build(
        novi({
          ...extra,
          marks: [
            bar(months, { x: "month", y: "revenue" }),
            line(months, { x: "month", y: "rate", axis: "rate", color: "#eeeeee" }),
          ],
        }),
      );
    expect(axisOf(pale({}).scene, "rate")!.paints.label.color).toBe("#eeeeee");
    for (const theme of [
      "high-contrast",
      { extends: "high-contrast-dark" },
      { style: { tickLabel: { color: "#222222" } } },
    ] as const) {
      const rate = axisOf(pale({ theme }).scene, "rate")!;
      expect(rate.paints.label.color).not.toBe("#eeeeee");
      expect(rate.paints.title.color).not.toBe("#eeeeee");
      expect(rate.title?.text).toBe("rate");
    }
    // Points colored by a number field paint a ramp: the axis keeps the theme's ink.
    const { scene } = build({
      marks: [
        bar(months, { x: "month", y: "revenue" }),
        point(months, { x: "month", y: "rate", axis: "rate", color: "orders" }),
      ],
      yAxes: [{ name: "rate", place: { side: "right" } }],
    });
    expect(axisOf(scene, "rate")!.paints.label.color).toBe(axisOf(scene, "x")!.paints.label.color);
  });

  it("draw one grid per panel: y's, or the axis that asks for it", () => {
    const own = build(novi({ yAxes: [{ name: "rate", place: { side: "right" }, grid: true }] }));
    expect(gridAt(own.scene.panels[0]!, "y")).toEqual(
      axisOf(own.scene, "rate")!.ticks.map(({ position }) => position),
    );
    const none = build(novi({ y: { grid: false } }));
    expect(gridAt(none.scene.panels[0]!, "y")).toEqual([]);
    expect(() =>
      build(
        novi({
          y: { grid: true },
          yAxes: [{ name: "rate", place: { side: "right" }, grid: true }],
        }),
      ),
    ).toThrow(/yAxes\[0\]\.grid: y draws the grid lines already; set grid on one value axis/);
    // As guides leave the settings: a guide's grid asks, and overrides the declaration's.
    expect(() =>
      build(
        novi({
          guides: [axisGuide({ scale: "y", grid: true }), axisGuide({ scale: "rate", grid: true })],
        }),
      ),
    ).toThrow(/chart guides\[1\]\.grid: y draws the grid lines already/);
    const overridden = build(
      novi({
        y: { grid: true },
        yAxes: [{ name: "rate", place: { side: "right" }, grid: true }],
        guides: [axisGuide({ scale: "rate", grid: false })],
      }),
    );
    expect(gridAt(overridden.scene.panels[0]!, "y")).toEqual(
      axisOf(overridden.scene, "y")!.ticks.map(({ position }) => position),
    );
    // Refused with the configuration: an update keeps the chart as it was.
    const { model } = build(novi());
    expect(() =>
      model.update(
        novi({
          y: { grid: true },
          yAxes: [{ name: "rate", place: { side: "right" }, grid: true }],
        }),
      ),
    ).toThrow(/draws the grid lines already/);
    expect(gridAt(model.scene(estimateText).panels[0]!, "y")).toEqual(
      axisOf(model.scene(estimateText), "y")!.ticks.map(({ position }) => position),
    );
    // In subplots, axes asking in different panels each draw their panel's.
    const subplots = (b: ChartConfig["marks"]) =>
      build({
        panels: panels([{ id: "a" }, { id: "b", yAxes: { rate: { grid: true } } }]),
        y: { grid: true },
        yAxes: [{ name: "rate", place: { side: "right" } }],
        marks: [bar(months, { x: "month", y: "revenue", panel: "a" }), ...b],
      });
    const rate = line(months, { x: "month", y: "rate", axis: "rate", panel: "b" });
    const apart = subplots([rate]);
    expect(gridAt(apart.scene.panels[1]!, "y")).toEqual(
      axisOf(apart.scene, "rate", 1)!.ticks.map(({ position }) => position),
    );
    expect(() => subplots([bar(months, { x: "month", y: "revenue", panel: "b" }), rate])).toThrow(
      'panels[1].yAxes["rate"].grid: y draws the grid lines of panel "b" already; set grid on one value axis',
    );
    // Without yAxes, y's grid lines win where both ask, as they did.
    const both = (settings: Partial<ChartConfig>) =>
      build({
        marks: [
          bar(months, { x: "month", y: "revenue" }),
          line(months, { x: "month", y: "orders", axis: "right" }),
        ],
        ...settings,
      }).scene;
    const ticksOf = (scene: Scene, scale: string) =>
      axisOf(scene, scale)!.ticks.map(({ position }) => position);
    const two = both({ y: { grid: true }, yRight: { grid: true } });
    expect(gridAt(two.panels[0]!, "y")).toEqual(ticksOf(two, "y"));
    // An explicit request beats a default: yRight's grid: true draws its
    // lines where y leaves its grid to the default, or turns it off.
    for (const y of [undefined, { grid: false }]) {
      const right = both({ y, yRight: { grid: true } });
      expect(gridAt(right.panels[0]!, "y")).toEqual(ticksOf(right, "yRight"));
      expect(ticksOf(right, "yRight")).not.toEqual(ticksOf(right, "y"));
    }
    // Neither asking, y's by default; y's off, none.
    expect(gridAt(both({}).panels[0]!, "y")).toEqual(ticksOf(both({}), "y"));
    expect(gridAt(both({ y: { grid: false } }).panels[0]!, "y")).toEqual([]);
  });

  it("give each subplot's axis its own settings", () => {
    const { scene } = build(
      {
        ...novi(),
        marks: [
          bar(months, { x: "month", y: "revenue", panel: "a" }),
          line(months, { x: "month", y: "rate", axis: "rate", panel: "a" }),
          line(months, { x: "month", y: "rate", axis: "rate", panel: "b" }),
        ],
        panels: panels([
          { id: "a", yAxes: { rate: { title: "rate in a" } } },
          { id: "b", yAxes: { rate: { show: false } } },
        ]),
      },
      640,
      480,
    );
    expect(axisOf(scene, "rate", 0)?.title?.text).toBe("rate in a");
    expect(axisOf(scene, "rate", 1)).toBeUndefined();
  });

  it("draw in static SVG and load from specs as from options", () => {
    const { config } = loadSpec(fixture.spec as ChartSpec);
    const fromSpec = renderToSVG({ ...config, locale: "en-US", width: 640, height: 320 });
    const fromOptions = renderToSVG({ width: 640, height: 320, locale: "en-US", ...novi() });
    // The same drawing, but for the ids of its parts.
    const ids = (svg: string) => svg.replaceAll(/herceg-svg-\d+/g, "herceg-svg");
    expect(ids(fromSpec)).toBe(ids(fromOptions));
    expect(fromSpec).toContain(">0.032<");
    // A guide refines a declared axis on its side, in specs too; another side is refused.
    const refined = (place?: object) =>
      loadSpec({
        ...fixture.spec,
        guides: [{ type: "axis", scale: "rate", ticks: 3, ...(place && { place }) }],
      } as ChartSpec);
    const drawn = (place?: object) =>
      ids(renderToSVG({ ...refined(place).config, width: 640, height: 320 }));
    expect(drawn({ side: "right" })).toBe(drawn());
    expect(drawn()).not.toBe(ids(fromSpec));
    expect(() =>
      renderToSVG({ ...refined({ side: "left" }).config, width: 640, height: 320 }),
    ).toThrow(
      /chart guides\[0\]\.place\.side: value axis "rate" is on the right, as chart yAxes\[0\]\.place says/,
    );
  });
});

describe("values on named value axes", () => {
  /** Novi's chart as she wrote it: each measure read in its own axis' format. */
  const formatted = (): ChartConfig => ({
    y: { title: "Revenue (USD)", tooltipFormat: { number: ",.0f", prefix: "$" } },
    yAxes: [
      { name: "orders", place: { side: "right" }, tooltipFormat: { number: ",.0f" } },
      {
        name: "rate",
        place: { side: "right" },
        format: { number: ".0%" },
        tooltipFormat: { number: ".1%" },
      },
    ],
    marks: [
      bar(months, { x: "month", y: "revenue" }),
      line(months, { x: "month", y: "orders", axis: "orders" }),
      line(months, { x: "month", y: "rate", axis: "rate" }),
    ],
  });

  it("read in their axes' formats in static SVG's titles and the chart's description", () => {
    const svg = renderToSVG(
      { ...formatted(), locale: "en-US", width: 640, height: 320 },
      { tooltip: "title" },
    );
    const titles = [...svg.matchAll(/<title>([^<]*)<\/title>/g)].map(([, text]) =>
      text!.replaceAll(/&#10;|\n/g, " "),
    );
    expect(titles).toEqual(
      expect.arrayContaining(["Jan revenue: $48,200", "Jan orders: 38", "Jan rate: 2.1%"]),
    );
    const { model } = build(formatted());
    const described = describeChart(model);
    expect(described).toContain("rate (axis rate)");
    expect(described).toMatch(/1\.9%.*3\.1%/);
    // Ticks keep their own format.
    expect(svg).toContain(">3%<");
  });

  it("read as shares in filled stacks, whatever the left axis writes", () => {
    const data = table({ t: [0], a: [1], b: [3], cost: [2] });
    const { model } = build({
      marks: [
        area(data, { x: "t", y: ["a", "b"], stack: "fill", axis: "share" }),
        line(data, { x: "t", y: "cost" }),
      ],
      y: { tooltipFormat: { number: ",.2f", prefix: "$" } },
      yAxes: [{ name: "share", place: { side: "right" }, tooltipFormat: { number: ".1%" } }],
    });
    const { points } = positionOf(model, model.series()[0]!.key, 0)!;
    expect(points.map((p) => p.text)).toEqual([
      "25.0% share (1 raw)",
      "75.0% share (3 raw)",
      "$2.00",
    ]);
  });
});

describe("named value axes refuse", () => {
  const refused = (config: Partial<ChartConfig>) => () => build({ ...novi(), ...config });
  it("names marks give that the chart does not declare", () => {
    // The full check of options refuses them (static exports check first).
    const marks = [line(months, { x: "month", y: "rate", axis: "rates" })];
    expect(() => renderToSVG({ ...novi(), marks, width: 640, height: 320 })).toThrow(
      /line axis: unknown value axis "rates"; use "left", "right", or "rate", or declare it in yAxes/,
    );
  });

  it("a coordinate naming a declared axis but on a mark not on it", () => {
    expect(
      refused({
        marks: [line(months, { x: "month", y: { field: "rate", scale: "rate" } })],
      }),
    ).toThrow(
      /chart marks\[0\]\.y\.scale: value axis "rate" of yAxes places the y of marks on it; give the mark axis: "rate"/,
    );
    expect(
      refused({
        marks: [point(months, { x: { field: "rate", scale: "rate" }, y: "orders" })],
      }),
    ).toThrow(/chart marks\[0\]\.x\.scale: value axis "rate" of yAxes places values along y only/);
    // A vertical rule's span runs along y, on the axis the rule is on.
    expect(() =>
      build(
        novi({
          marks: [
            ...novi().marks,
            rule({
              x: { data: "Feb" },
              axis: "rate",
              span: [
                { data: 0.02, scale: "rate" },
                { data: 0.03, scale: "rate" },
              ],
            }),
          ],
        }),
      ),
    ).not.toThrow();
  });

  it("names x, y, and yRight answer to, names declared twice, and names of scales", () => {
    expect(refused({ yAxes: [{ name: "right", place: { side: "right" } }] })).toThrow(
      /chart yAxes\[0\]\.name: "right" is the right y axis' scale as marks' axis; give the value axis another name/,
    );
    expect(
      refused({
        yAxes: [
          { name: "rate", place: { side: "right" } },
          { name: "rate", place: { side: "left" } },
        ],
      }),
    ).toThrow(/chart yAxes\[1\]\.name: "rate" is declared at yAxes\[0\] already, on the right/);
    expect(
      refused({
        scales: { rate: { type: "linear" } },
        guides: [axisGuide({ scale: "rate", place: { side: "left" } })],
      }),
    ).toThrow(
      /chart yAxes\[0\]\.name: "rate" names a scale of the chart's scales too; give the value axis another name/,
    );
  });

  it("an axis without a side, and subplots' settings of undeclared axes or of where an axis goes", () => {
    expect(refused({ yAxes: [{ name: "rate" } as never] })).toThrow(
      /chart yAxes\[0\]\.place: expected \{ side: "left" \} or \{ side: "right" \}; received undefined/,
    );
    expect(
      refused({
        panels: panels([{ id: "a", yAxes: { rates: { title: "x" } } }]),
      }),
    ).toThrow(
      /chart panels\[0\]\.yAxes\["rates"\]: the chart declares no value axis "rates" in yAxes; name one of "rate"/,
    );
    expect(
      refused({
        panels: panels([{ id: "a", yAxes: { rate: { place: { side: "left" } } as never } }]),
      }),
    ).toThrow(
      /chart panels\[0\]\.yAxes\["rate"\]\.place: a value axis' place is the chart's; give it on the chart's yAxes\[0\]/,
    );
  });
});
