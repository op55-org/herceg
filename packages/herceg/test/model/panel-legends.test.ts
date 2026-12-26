// Panels' legends: what a panel draws, hidden and shown there, beside the
// chart's legend, which the visibility kept on the model keeps in step.
import { describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { axis, legend } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { columns, inset, panel, rows } from "../../src/layout.ts";
import { bar } from "../../src/marks/bar.ts";
import { geopoint } from "../../src/marks/geopoint.ts";
import { line } from "../../src/marks/line.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { facet } from "../../src/model/facet.ts";
import type { AxisInspection } from "../../src/model/inspect.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { NO_PAGE } from "../../src/render/fallbacks.ts";
import {
  type ArcGeometry,
  guidesOf,
  type LegendGuide,
  type LegendItem,
  type LineGeometry,
  type PointGeometry,
  type RectGeometry,
  type Scene,
} from "../../src/scene/scene.ts";
import type { SidePlace } from "../../src/spec/place.ts";

function model(config: ChartConfig, width = 800, height = 500) {
  const built = new ChartModel(
    { locale: "en-US", timeZone: "UTC", ...config },
    NO_PAGE,
    staticCompilers(),
  );
  built.setSize(width, height, 1);
  return built;
}

const data = table({
  t: [0, 1, 2, 0, 1, 2, 0, 1, 2],
  p99: [120, 180, 150, 90, 110, 130, 60, 70, 65],
  errors: [3, 5, 2, 1, 4, 2, 0, 1, 1],
  region: ["eu", "eu", "eu", "us", "us", "us", "ap", "ap", "ap"],
});
// The rows of one table, so that a region has one identity in both panels.
const marks = [
  line(data, { x: "t", y: "p99", color: "region", panel: "latency" }),
  line(data, { x: "t", y: "errors", color: "region", panel: "errors" }),
];
const layout = panels(columns([2, 1], [panel({ id: "latency" }), panel({ id: "errors" })]));
const legends = (scene: Scene) => guidesOf(scene, "legend") as LegendGuide[];
const labels = (guide: LegendGuide | undefined) => guide?.entries.map(({ label }) => label);
/** The series an entry hides and shows, as the legend's buttons do. */
const targets = (entry: LegendItem) => [entry.targets ?? entry.key].flat();
/**
 * Presses an entry's button as legends do (dom/legend.ts, `setVisibility`):
 * shows what it lets go of where it is hidden or mixed, else hides its targets.
 */
function press(chart: ChartModel, entry: LegendItem, panel?: string, of = layout) {
  const show = !!(entry.hidden || entry.mixed);
  const keys = (show && entry.shows) || targets(entry);
  const { hidden } = chart;
  hidden.panels = of.visibility(hidden, keys, show, panel);
  for (const key of panel === undefined ? keys : []) {
    const stored = hidden.groups.get(key) ?? key;
    if (show) hidden.delete(stored);
    else hidden.add(stored);
  }
}
/** How many of what `kind` draws (points, or sectors) a panel of `scene` draws. */
const drawnIn = (scene: Scene, key: string, kind: "point" | "arc" = "point") =>
  scene.panels
    .find((p) => p.key === key)!
    .marks.filter((g): g is PointGeometry | ArcGeometry => g.kind === kind)
    .reduce((sum, g) => sum + g.count, 0);
const strokes = (scene: Scene, key: string) =>
  scene.panels
    .find((p) => p.key === key)!
    .marks.filter((m): m is LineGeometry => m.kind === "line")
    .map(({ stroke }) => stroke);

describe("panel legends", () => {
  it("list what their panel draws, above it, and the chart's legend what they leave out", () => {
    const chart = model({ marks, panels: layout, guides: [legend({ panel: "errors" })] });
    const scene = chart.scene(estimateText);
    const [own, rest] = [
      legends(scene).find((g) => g.panel === "errors"),
      legends(scene).find((g) => g.panel === undefined),
    ];
    expect(labels(own)).toEqual(["eu", "us", "ap"]);
    // What a panel without a legend draws stays the chart's: all three, in latency.
    expect(labels(rest)).toEqual(["eu", "us", "ap"]);
    // With a legend in every panel, the chart needs none of its own.
    const both = model({
      marks,
      panels: layout,
      guides: [legend({ panel: "errors" }), legend({ panel: "latency" })],
    }).scene(estimateText);
    expect(legends(both).map((g) => [g.panel, labels(g)])).toEqual([
      ["errors", ["eu", "us", "ap"]],
      ["latency", ["eu", "us", "ap"]],
    ]);
    const errors = scene.panels.find((p) => p.key === "errors")!.plot;
    expect(own!.entries[0]!.y).toBeLessThan(errors.y);
    expect(own!.entries[0]!.x).toBeGreaterThanOrEqual(errors.x - 1);
    // Asked for, the chart's legend lists everything again.
    const forced = model({
      marks,
      panels: layout,
      guides: [legend({ panel: "errors" })],
      legend: true,
    }).scene(estimateText);
    expect(labels(legends(forced).find((g) => g.panel === undefined))).toEqual(["eu", "us", "ap"]);
  });

  it("go along their panel's side as their place aligns them, offset from it", () => {
    const sceneOf = (place: SidePlace) =>
      model({ marks, panels: layout, guides: [legend({ panel: "errors", place })] }).scene(
        estimateText,
      );
    const plain = sceneOf({ side: "top" });
    const moved = sceneOf({ side: "top", align: "end", offset: 30 });
    const plotOf = (scene: Scene) => scene.panels.find((p) => p.key === "errors")!.plot;
    const xsOf = (scene: Scene) =>
      legends(scene)
        .find((g) => g.panel === "errors")!
        .entries.map(({ x }) => x);
    // At the end of the plot's width, and 30 px further up, which the plot gives room for.
    expect(Math.min(...xsOf(moved))).toBeGreaterThan(Math.min(...xsOf(plain)) + 20);
    expect(plotOf(moved).y - plotOf(plain).y).toBeCloseTo(30, 0);
  });

  it("draw their swatches as the marks of their panel look", () => {
    const scene = model({
      marks: [
        line(data, { x: "t", y: "p99", color: "region", panel: "latency", dash: "--" }),
        bar(data, { x: "t", y: "errors", color: "region", panel: "errors" }),
      ],
      panels: layout,
      guides: [legend({ panel: "errors", swatches: "mark" })],
    }).scene(estimateText);
    const own = legends(scene).find((g) => g.panel === "errors")!;
    // Boxes of the bars only, without the other panel's dashed lines.
    const kinds = new Set(
      own.entries.flatMap(({ sample }) => sample!.items.map(({ type }) => type)),
    );
    expect([...kinds]).toEqual(["rect"]);
  });

  it("beside their panel, make its plot at least as tall as they are, or refuse a chart too short", () => {
    const many = table({
      t: Array.from({ length: 16 }, (_, i) => i % 2),
      v: Array.from({ length: 16 }, (_, i) => i),
      s: Array.from({ length: 16 }, (_, i) => `series ${Math.floor(i / 2)}`),
    });
    const config = (height: number) =>
      model(
        {
          marks: [
            line(many, { x: "t", y: "v", color: "s", panel: "latency" }),
            line(many, { x: "t", y: "v", color: "s", panel: "errors" }),
          ],
          panels: panels(rows([1, 1], [panel("latency"), panel("errors")])),
          guides: [
            legend({ panel: "latency", place: { side: "right" } }),
            legend({ panel: "errors", place: { side: "right" } }),
          ],
        },
        800,
        height,
      );
    const scene = config(600).scene(estimateText);
    for (const key of ["latency", "errors"]) {
      const plot = scene.panels.find((p) => p.key === key)!.plot;
      const ys = legends(scene)
        .find((g) => g.panel === key)!
        .entries.map(({ y }) => y);
      expect(Math.max(...ys)).toBeLessThanOrEqual(plot.y + plot.height + 1);
    }
    expect(() => config(200).scene(estimateText)).toThrow(
      /layout: needs at least \d+ px of height/,
    );
  });

  it("wrap anew at a new size, as a chart made at that size does", () => {
    const many = table({
      t: Array.from({ length: 16 }, (_, i) => i % 2),
      v: Array.from({ length: 16 }, (_, i) => i),
      s: Array.from({ length: 16 }, (_, i) => `series ${Math.floor(i / 2)}`),
    });
    const config: ChartConfig = {
      marks: [
        line(many, { x: "t", y: "v", color: "s", panel: "latency" }),
        line(many, { x: "t", y: "v", color: "s", panel: "errors" }),
      ],
      panels: layout,
      guides: [legend({ panel: "latency" }), legend({ panel: "errors" })],
    };
    const plots = (scene: Scene) => scene.panels.map(({ plot }) => plot);
    const resized = model(config, 450, 700);
    resized.scene(estimateText);
    resized.setSize(1200, 140, 1);
    expect(plots(resized.scene(estimateText))).toEqual(
      plots(model(config, 1200, 140).scene(estimateText)),
    );
    // Shorter only, with y labels narrower in shorter plots, which are wider then.
    const narrow = table({
      t: Array.from({ length: 16 }, (_, i) => i % 2),
      v: Array.from({ length: 16 }, (_, i) => i * 0.02),
      s: Array.from({ length: 16 }, (_, i) => `xxxxxx${Math.floor(i / 2)}`),
    });
    const tall: ChartConfig = {
      marks: [
        line(narrow, { x: "t", y: "v", color: "s", panel: "latency" }),
        line(narrow, { x: "t", y: "v", color: "s", panel: "errors" }),
      ],
      panels: panels(columns([1, 1], [panel("latency"), panel("errors")])),
      guides: [legend({ panel: "latency" }), legend({ panel: "errors" })],
    };
    const shorter = model(tall, 380, 700);
    shorter.scene(estimateText);
    shorter.setSize(380, 180, 1);
    expect(plots(shorter.scene(estimateText))).toEqual(
      plots(model(tall, 380, 180).scene(estimateText)),
    );
  });

  it("wrap at their panel's width", () => {
    const many = table({
      t: Array.from({ length: 16 }, (_, i) => i % 2),
      v: Array.from({ length: 16 }, (_, i) => i),
      s: Array.from({ length: 16 }, (_, i) => `series ${Math.floor(i / 2)}`),
    });
    const scene = model({
      marks: [
        line(many, { x: "t", y: "v", color: "s", panel: "latency" }),
        line(many, { x: "t", y: "v", color: "s", panel: "errors" }),
      ],
      panels: layout,
      guides: [legend({ panel: "latency" }), legend({ panel: "errors" })],
    }).scene(estimateText);
    const [first, second] = ["latency", "errors"].map((key) => ({
      plot: scene.panels.find((p) => p.key === key)!.plot,
      xs: legends(scene)
        .find((g) => g.panel === key)!
        .items.flatMap((item) =>
          item.type === "text" ? [item.x + estimateText(item.text, item.paint.css)] : [],
        ),
    }));
    // Each legend's rows end before the next panel, and inside the chart.
    expect(Math.max(...first!.xs)).toBeLessThan(second!.plot.x);
    expect(Math.max(...second!.xs)).toBeLessThanOrEqual(800);
    // Long y labels in the first panel, and a legend over an inset of 300 px.
    const wide = table({
      t: Array.from({ length: 16 }, (_, i) => i % 2),
      v: Array.from({ length: 16 }, (_, i) => 1_000_000 * i),
      s: Array.from({ length: 16 }, (_, i) => `series ${Math.floor(i / 2)}`),
    });
    const nested = model({
      marks: [
        line(wide, { x: "t", y: "v", color: "s", panel: "latency" }),
        line(many, { x: "t", y: "v", color: "s", panel: "errors" }),
        line(many, { x: "t", y: "v", color: "s", panel: "zoom" }),
      ],
      panels: panels(
        columns(
          [1, 1],
          [
            panel("latency"),
            panel("errors", [inset("zoom", { width: { px: 300 }, height: { fraction: 0.8 } })]),
          ],
        ),
      ),
      guides: [legend({ panel: "latency" }), legend({ panel: "zoom" })],
    }).scene(estimateText);
    const ends = (key: string) =>
      Math.max(
        ...legends(nested)
          .find((g) => g.panel === key)!
          .items.flatMap((item) =>
            item.type === "text" ? [item.x + estimateText(item.text, item.paint.css)] : [],
          ),
      );
    const plotOf = (key: string) => nested.panels.find((p) => p.key === key)!.plot;
    expect(ends("latency")).toBeLessThan(plotOf("errors").x);
    expect(ends("zoom")).toBeLessThanOrEqual(plotOf("zoom").x + plotOf("zoom").width + 1);
  });

  it("go above the axes listed above their panel", () => {
    const chart = new ChartModel(
      {
        locale: "en-US",
        timeZone: "UTC",
        marks,
        panels: panels(columns([1, 1], [panel("latency"), panel("errors")])),
        guides: [legend({ panel: "errors" }), axis({ scale: "x", place: { side: "top" } })],
      },
      NO_PAGE,
      staticCompilers(),
    );
    chart.setSize(800, 500, 1);
    const scene = chart.scene(estimateText);
    const errors = scene.panels.find((p) => p.key === "errors")!;
    const top = errors.axes.find((a) => a.side === "top")!;
    const labelsAt = top.items.flatMap((item) => (item.type === "text" ? [item.y] : []));
    const own = legends(scene).find((g) => g.panel === "errors")!;
    // The legend's lowest entry is above the axis' highest label.
    expect(Math.max(...own.entries.map(({ y }) => y)) + 6).toBeLessThan(Math.min(...labelsAt) - 4);
  });

  it("refuse a panel the chart does not have, and a chart without subplots", () => {
    expect(() =>
      model({ marks, panels: layout, guides: [legend({ panel: "traffic" })] }).scene(estimateText),
    ).toThrow('guides[0].panel: no panel "traffic"; name one of "latency", "errors"');
    expect(() =>
      model({
        marks: [line(data, { x: "t", y: "p99", color: "region" })],
        guides: [legend({ panel: "x" })],
      }).scene(estimateText),
    ).toThrow(
      "guides[0].panel: lists a subplot's marks, and the chart has no subplots; drop panel",
    );
  });

  it("hide a series in their panel only, which the chart's legend shows as mixed", () => {
    const chart = model({
      marks,
      panels: layout,
      guides: [legend({ panel: "errors" }), legend({})],
    });
    const before = chart.scene(estimateText);
    const colors = { latency: strokes(before, "latency"), errors: strokes(before, "errors") };
    expect(colors.latency).toHaveLength(3);
    // Hidden in errors, eu is still drawn in latency.
    const own = legends(before).find((g) => g.panel === "errors")!;
    expect(labels(own)).toEqual(["eu", "us", "ap"]);
    const [hiding] = own.entries;
    chart.hidden.panels.set("errors", new Map(targets(hiding!).map((key) => [key, true])));
    const after = chart.scene(estimateText);
    expect(strokes(after, "latency")).toEqual(colors.latency);
    // The other series keeps its color.
    expect(strokes(after, "errors")).toEqual(colors.errors.slice(1));
    const shown = legends(after).find((g) => g.panel === "errors")!;
    expect(shown.entries.map(({ hidden }) => hidden)).toEqual([true, false, false]);
    const chartWide = legends(after).find((g) => g.panel === undefined)!;
    const eu = chartWide.entries.find(({ label }) => label === "eu")!;
    expect([eu.hidden, eu.mixed]).toEqual([false, true]);
    // Static output fades it halfway, as the live legend does.
    const opacities = chartWide.items.map((item) => ("opacity" in item ? item.opacity : 1));
    expect(opacities.slice(0, 2)).toEqual([0.7, 0.7]);
    expect(opacities.slice(2)).not.toContain(0.7);
  });

  it("leave marks of every panel to the chart's visibility, their stacks whole", () => {
    const chart = model({
      marks: [
        line(data, { x: "t", y: "p99", color: "region", panel: "latency" }),
        bar(data, { x: "t", y: "errors", color: "region", stack: true, panel: "*" }),
      ],
      panels: layout,
      guides: [legend({ panel: "latency" })],
    });
    const before = chart.scene(estimateText);
    const bars = (scene: Scene) =>
      scene.panels
        .find((p) => p.key === "latency")!
        .marks.filter((m): m is RectGeometry => m.kind === "rect")
        .map(({ key, count }) => [key, count]);
    const was = bars(before);
    const [eu] = legends(before).find((g) => g.panel === "latency")!.entries;
    // Hidden by the panel's legend (its series there), or by the region's key, as getLegend gives it.
    for (const keys of [targets(eu!), [eu!.key]]) {
      chart.hidden.panels.set("latency", new Map(keys.map((key) => [key, true])));
      const after = chart.scene(estimateText);
      // The line's eu goes in latency; the bars of every panel keep every series' bars.
      expect(strokes(after, "latency")).toHaveLength(2);
      expect(bars(after)).toEqual(was);
      // And the tooltip finds them as drawn: every series' bars, and the line's others.
      const plot = after.panels.find((p) => p.key === "latency")!.plot;
      const inspection = chart.inspect(
        plot.x + plot.width / 2,
        plot.y + plot.height / 2,
        "nearest-x",
        "latency",
      ) as AxisInspection;
      const marksOf = (mark: number) =>
        inspection.points.filter((point) => point.mark === mark).map(({ label }) => label);
      expect(marksOf(1)).toEqual(["eu", "us", "ap"]);
      expect(marksOf(0)).toEqual(["us", "ap"]);
    }
  });

  it("keep a stack whole of what a panel hides by its entry, through updates of other options", () => {
    const rows = table({ t: [0, 0], v: [3, 2], k: ["first", "second"] });
    const config: ChartConfig = {
      marks: [
        bar(rows, { x: "t", y: "v", color: "k", stack: true, panel: "latency" }),
        line(data, { x: "t", y: "errors", panel: "errors" }),
      ],
      panels: layout,
    };
    const chart = model(config);
    const before = chart.scene(estimateText);
    const [first] = legends(before)[0]!.entries;
    chart.hidden.panels.set("latency", new Map([[first!.key, true]]));
    const domain = () =>
      chart
        .panels()
        .find(({ key }) => key === "latency")!
        .y.domain.map((v) => Math.round(v));
    chart.scene(estimateText);
    const hiddenDomain = domain();
    expect(hiddenDomain[1]).toBeLessThan(3);
    // An update that changes nothing drawn joins the series again and stacks them as hidden.
    chart.update({ locale: "en-US", timeZone: "UTC", ...config, description: "Requests" });
    chart.scene(estimateText);
    expect(domain()).toEqual(hiddenDomain);
  });

  it("leave to the chart's legend what a panel's legend does not list, ramps of other panels included", () => {
    const other = table({ t: [0, 1, 2], v: [1, 2, 3], kind: ["x", "y", "x"] });
    const shades = table({ t: [0, 1, 2], v: [1, 2, 3], heat: [0.1, 0.5, 0.9] });
    const config: ChartConfig = {
      marks: [
        line(data, { x: "t", y: "p99", color: "region", panel: "latency", id: "regions" }),
        line(other, { x: "t", y: "v", color: "kind", panel: "latency", id: "kinds" }),
        point(shades, { x: "t", y: "v", color: "heat", panel: "errors" }),
      ],
      panels: layout,
      guides: [legend({ panel: "latency", include: [{ mark: "regions", channel: "series" }] })],
    };
    const scene = model(config).scene(estimateText);
    const own = legends(scene).find((g) => g.panel === "latency")!;
    expect(labels(own)).toEqual(["eu", "us", "ap"]);
    // The kinds are drawn in latency but listed by no legend there: the chart's lists them,
    // with the points of errors, which has no legend.
    expect(labels(legends(scene).find((g) => g.panel === undefined))).toEqual(["x", "y", "v"]);
    // The errors panel's ramp is not latency's.
    const ramps = guidesOf(scene, "ramp");
    expect(ramps.every((ramp) => !own.items.includes(ramp.items[0]!))).toBe(true);
  });

  it("list a mark left out of legends where a panel's legend names it, by its color too", () => {
    const quiet = [
      line(data, { x: "t", y: "p99", color: "region", panel: "latency", id: "p99", legend: false }),
      line(data, { x: "t", y: "errors", color: "region", panel: "errors", id: "errors" }),
    ];
    const scene = model({
      marks: quiet,
      panels: layout,
      guides: [legend({ panel: "latency", include: [{ mark: "p99", channel: "color" }] })],
    }).scene(estimateText);
    expect(labels(legends(scene).find((g) => g.panel === "latency"))).toEqual(["eu", "us", "ap"]);
    // A panel's legend naming nothing leaves it out.
    const plain = model({
      marks: quiet,
      panels: layout,
      guides: [legend({ panel: "latency" })],
    }).scene(estimateText);
    expect(legends(plain).find((g) => g.panel === "latency")).toBeUndefined();
  });

  it("show a map's color ramp in its panel's legend, with the chart's legend off", () => {
    const places = table({ lon: [0, 10, 20], lat: [0, 5, 10], heat: [1, 2, 3] });
    for (const chartLegend of [undefined, false]) {
      const scene = model({
        marks: [
          line(data, { x: "t", y: "p99", color: "region", panel: "latency" }),
          geopoint(places, { longitude: "lon", latitude: "lat", color: "heat", panel: "map" }),
        ],
        panels: panels(columns([1, 1], [panel("latency"), panel("map")])),
        guides: [legend({ panel: "map" })],
        ...(chartLegend === false && { legend: false }),
      }).scene(estimateText);
      // One ramp, the map's legend's: the chart's leaves it to that one.
      expect(guidesOf(scene, "ramp")).toHaveLength(1);
      const map = scene.panels.find((p) => p.key === "map")!.plot;
      const xs = guidesOf(scene, "ramp")[0]!.items.flatMap((item) =>
        "x" in item && typeof item.x === "number" ? [item.x] : [],
      );
      expect(Math.min(...xs)).toBeGreaterThanOrEqual(map.x - 1);
    }
  });

  it("know marks after a pie by their places in the chart, and list what is drawn beside it", () => {
    const shares = table({ k: ["a", "b"], n: [3, 1] });
    const sized = table({ t: [0, 1, 2], v: [1, 2, 3], n: [1, 5, 9] });
    const layout = panels(columns([1, 1], [panel("share"), panel("points")]));
    // The points' own legend keeps their size key, the chart's legend off.
    const points = model({
      legend: false,
      marks: [
        pie(shares, { category: "k", value: "n", panel: "share" }),
        point(sized, { x: "t", y: "v", size: "n", panel: "points" }),
      ],
      panels: layout,
      guides: [legend({ panel: "points" })],
    }).scene(estimateText);
    expect(guidesOf(points, "key")).toHaveLength(1);
    // A rule's label beside the pie is in the pie's legend, after its slices.
    const beside = model({
      marks: [
        pie(shares, { category: "k", value: "n", panel: "share" }),
        rule({ x: { px: 40 }, label: "Target", legend: true, panel: "share" }),
      ],
      panels: layout,
      guides: [legend({ panel: "share" })],
    }).scene(estimateText);
    expect(labels(legends(beside).find((g) => g.panel === "share"))).toEqual(["a", "b", "Target"]);
    expect(labels(legends(beside).find((g) => !g.panel)) ?? []).not.toContain("Target");
  });

  it("show a legend's own entries hidden where every series they name is", () => {
    // Also of a mark the derived entries leave out.
    for (const [where, quiet] of [
      ["errors", false],
      [undefined, false],
      [undefined, true],
    ] as const) {
      const chart = model({
        marks: [
          line(data, { x: "t", y: "p99", color: "region", panel: "latency", id: "p99" }),
          line(data, {
            x: "t",
            y: "errors",
            color: "region",
            panel: "errors",
            id: "errors",
            ...(quiet && { legend: false }),
          }),
        ],
        panels: layout,
        guides: [
          legend({
            ...(where && { panel: where }),
            include: [],
            entries: [{ key: "all", label: "Errors", targets: [{ mark: "errors" }] }],
          }),
        ],
      });
      // Beside the chart's legend, which lists the series it leaves.
      const entry = (scene: Scene) =>
        legends(scene)
          .filter((g) => g.panel === where)
          .flatMap((g) => g.entries)
          .find((e) => e.key === "all")!;
      const shown = entry(chart.scene(estimateText));
      expect(shown.hidden).toBe(false);
      // Hidden in errors, the only panel drawing them.
      chart.hidden.panels.set("errors", new Map(targets(shown).map((key) => [key, true])));
      expect(entry(chart.scene(estimateText)).hidden).toBe(true);
    }
  });

  it("leave to the chart's legend what a panel's own entries do not toggle", () => {
    const own = (targets: string[]) =>
      model({
        marks: [
          line(data, { x: "t", y: "p99", color: "region", panel: "latency", id: "q" }),
          line(data, { x: "t", y: "errors", panel: "latency", id: "r" }),
        ],
        panels: layout,
        guides: [
          legend({
            panel: "latency",
            include: [],
            entries: [
              { key: "own", label: "Own", targets: targets.map((mark) => ({ mark })) },
              { key: "note", label: "Note" },
            ],
          }),
        ],
      });
    const chartLegend = (targets: string[]) =>
      labels(legends(own(targets).scene(estimateText)).find((g) => g.panel === undefined));
    // Targeting q, it covers q's regions there; r stays the chart's.
    expect(chartLegend(["q"])).toEqual(["errors"]);
    // Targeting nothing, an entry that explains covers nothing.
    expect(chartLegend([])).toEqual(["eu", "us", "ap", "errors"]);
    expect(chartLegend(["q", "r"])).toBeUndefined();
  });

  it("group bars and dodged points by what their panel draws", () => {
    const summary = table({
      day: ["thu", "thu", "thu", "fri", "fri", "fri"],
      sex: ["f", "m", "x", "f", "m", "x"],
      mean: [2, 3, 4, 5, 6, 7],
    });
    const chart = model({
      marks: [
        bar(summary, { x: "day", y: "mean", series: "sex", panel: "latency" }),
        point(summary, { x: "day", y: "mean", series: "sex", dodge: true, panel: "latency" }),
        bar(summary, { x: "day", y: "mean", series: "sex", panel: "errors" }),
      ],
      panels: layout,
    });
    const [f] = legends(chart.scene(estimateText))[0]!.entries;
    // Hidden in the chart, shown again in latency.
    chart.hidden.add(f!.key);
    chart.hidden.panels.set("latency", new Map([[f!.key, false]]));
    const scene = chart.scene(estimateText);
    const of = <G>(key: string, kind: string) =>
      scene.panels.find((p) => p.key === key)!.marks.filter((m) => m.kind === kind) as G[];
    const centers = (bars: RectGeometry) => bars.rects[0]! + bars.rects[2]! / 2;
    const latency = of<RectGeometry>("latency", "rect").map(centers);
    expect(new Set(latency).size).toBe(3);
    const points = of<PointGeometry>("latency", "point").map(({ coords }) => coords[0]!);
    expect(points.map(Math.round)).toEqual(latency.map(Math.round));
    // Two groups in errors, where it stays hidden.
    expect(new Set(of<RectGeometry>("errors", "rect").map(centers)).size).toBe(2);
  });

  it("let a chart-wide change clear what panels set of it", () => {
    const set = panels(columns([1, 1], [panel({ id: "latency" }), panel({ id: "errors" })]));
    const chart = model({ marks, panels: set });
    const hidden = chart.hidden;
    hidden.panels.set(
      "errors",
      new Map([
        ["eu", true],
        ["us", false],
      ]),
    );
    // Shown in errors, and hidden everywhere else.
    const local = set.visibility(hidden, ["us"], false, "latency");
    expect(local.get("latency")).toEqual(new Map([["us", true]]));
    expect(local.get("errors")).toEqual(hidden.panels.get("errors"));
    // A change for the whole chart lets go of the panels' settings of it.
    const wide = set.visibility(hidden, ["eu"], true, undefined);
    expect(wide.get("errors")).toEqual(new Map([["us", false]]));
    expect(
      set.overrides(
        new Map([
          [
            "errors",
            new Map([
              ["eu", true],
              ["us", false],
            ]),
          ],
        ]),
      ),
    ).toEqual({
      panels: { errors: { hidden: ["eu"], shown: ["us"] } },
    });
    expect(() => set.visibility(hidden, ["eu"], true, "traffic")).toThrow(
      'setVisibility panel: no panel "traffic"',
    );
  });

  it("keep each series' color in every facet panel when one is hidden", () => {
    const chart = model({
      marks: [line(data, { x: "t", y: "p99", series: "region" })],
      facet: facet("region"),
    });
    // Each panel's lines by series, with their colors.
    const colorsOf = (scene: Scene) =>
      scene.panels.map((p) =>
        Object.fromEntries(
          p.marks.filter((m): m is LineGeometry => m.kind === "line").map((m) => [m.key, m.stroke]),
        ),
      );
    const before = chart.scene(estimateText);
    const was = colorsOf(before);
    const eu = legends(before)[0]!.entries.find(({ label }) => label === "eu")!;
    for (const key of targets(eu)) chart.hidden.add(key);
    const now = colorsOf(chart.scene(estimateText));
    for (const [i, colors] of now.entries()) {
      const { '[0,"eu"]': hidden, ...kept } = was[i]!;
      expect(hidden).toBeDefined();
      expect(colors).toEqual(kept);
    }
  });
});

describe("panel legends of what legends compose", () => {
  it("show the chart's own entries hidden where panels hide the rows they target", () => {
    const rows = table({ t: [0, 1, 2], v: [1, 2, 3], kind: ["a", "b", "a"] });
    const chart = model({
      marks: [point(rows, { x: "t", y: "v", panel: "errors", id: "p" })],
      panels: layout,
      legend: {
        include: [],
        entries: [{ key: "a", label: "A", targets: [{ mark: "p", field: "kind", values: ["a"] }] }],
      },
    });
    const entry = () =>
      legends(chart.scene(estimateText))
        .flatMap((g) => g.entries)
        .find(({ key }) => key === "a")!;
    expect(entry().hidden).toBe(false);
    chart.hidden.panels.set("errors", new Map(targets(entry()).map((key) => [key, true])));
    expect(entry().hidden).toBe(true);
  });

  it("show in a panel what its legend shows there, over a mark the chart hides whole", () => {
    const rows = table({ t: [0, 1, 2, 3], v: [1, 2, 3, 4], kind: ["a", "b", "a", "b"] });
    const chart = model({
      marks: [point(rows, { x: "t", y: "v", series: "kind", panel: "errors", id: "p" })],
      panels: layout,
      guides: [legend({ panel: "errors" })],
    });
    const drawn = () =>
      chart
        .scene(estimateText)
        .panels.find((p) => p.key === "errors")!
        .marks.filter((g): g is PointGeometry => g.kind === "point")
        .reduce((sum, g) => sum + g.count, 0);
    const a = chart.series().find((s) => s.label === "a")!;
    chart.hidden.add('{"mark":"p"}');
    chart.hidden.panels = layout.visibility(chart.hidden, [a.entry ?? a.key], true, "errors");
    // As its entry says: shown, drawn there.
    const entry = legends(chart.scene(estimateText))
      .find((g) => g.panel === "errors")!
      .entries.find(({ label }) => label === "a")!;
    expect(entry.hidden).toBe(false);
    expect(drawn()).toBe(2);
    // The mark hidden whole in the panel again hides all of it there.
    chart.hidden.panels = layout.visibility(chart.hidden, ['{"mark":"p"}'], false, "errors");
    expect(drawn()).toBe(0);
  });

  it("show rows a panel hides by value in its entries and the chart's, and the chart's show them", () => {
    const rows = table({ t: [0, 1, 2, 3], v: [1, 2, 3, 4], kind: ["a", "b", "a", "b"] });
    // The chart's legend too, which lists what the panel's does.
    const chart = model({
      marks: [point(rows, { x: "t", y: "v", series: "kind", panel: "errors", id: "p" })],
      panels: layout,
      legend: true,
      guides: [legend({ panel: "errors" })],
    });
    const zero = JSON.stringify({ mark: "p", field: "t", equals: "0" });
    chart.hidden.panels = layout.visibility(chart.hidden, [zero], false, "errors");
    const a = (panel?: string) =>
      legends(chart.scene(estimateText))
        .find((g) => g.panel === panel)!
        .entries.find(({ label }) => label === "a")!;
    expect([a().mixed, a("errors").mixed]).toEqual([true, true]);
    expect(a().shows).toContain(zero);
    chart.hidden.panels = layout.visibility(chart.hidden, a().shows!, true, undefined);
    const drawn = chart
      .scene(estimateText)
      .panels.find((p) => p.key === "errors")!
      .marks.filter((g): g is PointGeometry => g.kind === "point")
      .reduce((sum, g) => sum + g.count, 0);
    expect(drawn).toBe(4);
  });

  it.each([undefined, "share"])(
    "restore a targeted layout group after redraw from the legend in %s",
    (where) => {
      const places = table({ lon: [0, 1, 2, 3], lat: [0, 1, 0, 1], kind: ["a", "a", "b", "b"] });
      const of = panels(columns([1, 1], [panel("share"), panel("other")]));
      const entries = [
        { key: "mine", label: "Mine", targets: [{ mark: "m", field: "kind", values: ["a"] }] },
      ];
      const chart = model({
        marks: [
          geopoint(places, {
            longitude: "lon",
            latitude: "lat",
            series: "kind",
            panel: "share",
            id: "m",
          }),
        ],
        panels: of,
        legend: { entries },
        guides: [legend({ panel: "share", entries })],
      });
      const entry = () =>
        legends(chart.scene(estimateText))
          .find((g) => g.panel === where)!
          .entries.find(({ key }) => key === "mine")!;
      expect(entry().hidden).toBe(false);
      expect(drawnIn(chart.scene(estimateText), "share")).toBe(4);
      press(chart, entry(), where, of);
      expect(entry().hidden).toBe(true);
      expect(drawnIn(chart.scene(estimateText), "share")).toBe(2);
      press(chart, entry(), where, of);
      expect(entry().hidden).toBe(false);
      expect(drawnIn(chart.scene(estimateText), "share")).toBe(4);
      chart.hidden.panels.clear();
      chart.hidden.add('{"mark":"m"}');
      expect(entry().hidden).toBe(true);
      expect(drawnIn(chart.scene(estimateText), "share")).toBe(0);
      press(chart, entry(), where, of);
      expect(entry().hidden).toBe(false);
      expect(drawnIn(chart.scene(estimateText), "share")).toBe(where === undefined ? 4 : 2);
    },
  );

  it("aggregate the chart's entries over the panels whose marks read what they target", () => {
    const rows = table({ t: [0, 1, 2, 3], v: [1, 2, 3, 4], kind: ["a", "b", "a", "b"] });
    const chartEntry = (chart: ChartModel) =>
      legends(chart.scene(estimateText))
        .find((g) => g.panel === undefined)!
        .entries.find(({ key }) => key === "A")!;
    const own = [{ key: "local", label: "Local", targets: [{ scale: "cats", values: ["a"] }] }];
    const entries = [{ key: "A", label: "A", targets: [{ scale: "cats", values: ["a"] }] }];
    const scales: [{ type: "ordinal"; scope?: "panel" }, ChartConfig["marks"][number]][] = [
      [
        { type: "ordinal", scope: "panel" },
        line(rows, {
          x: "t",
          y: "v",
          panel: "errors",
          encode: { color: { field: "kind", scale: "cats" } },
        }),
      ],
      [
        { type: "ordinal" },
        point(rows, {
          x: "t",
          y: "v",
          series: false,
          panel: "errors",
          encode: { symbol: { field: "kind", scale: "cats" } },
        }),
      ],
    ];
    for (const [scale, mark] of scales) {
      const chart = model({
        marks: [mark],
        panels: layout,
        scales: { cats: scale },
        legend: { include: [], entries },
        guides: [legend({ panel: "errors", include: [], entries: own })],
      });
      // No mark of the other panel reads the scale: its key is none of the entry's.
      expect(targets(chartEntry(chart)).some((key) => key.includes("latency"))).toBe(false);
      const local = legends(chart.scene(estimateText))
        .find((g) => g.panel === "errors")!
        .entries.find(({ key }) => key === "local")!;
      chart.hidden.panels = layout.visibility(chart.hidden, targets(local), false, "errors");
      expect(chartEntry(chart).hidden, scale.scope ?? "chart").toBe(true);
    }
  });

  it("stack beside a panel nearest it in the order guides list them", () => {
    for (const side of ["left", "right"] as const) {
      const chart = model({
        marks: [...marks, rule({ y: 100, label: "SLO", panel: "latency", id: "slo" })],
        panels: layout,
        legend: false,
        guides: [
          legend({ panel: "latency", include: [{ mark: "slo" }], place: { side, scope: "panel" } }),
          legend({ panel: "latency", place: { side, scope: "panel" } }),
        ],
      });
      const scene = chart.scene(estimateText);
      const [first, second] = legends(scene).filter((g) => g.panel === "latency");
      const plot = scene.panels.find((p) => p.key === "latency")!.plot;
      const edge = side === "left" ? plot.x : plot.x + plot.width;
      const distance = (g: LegendGuide) => Math.abs(g.entries[0]!.x - edge);
      expect(distance(first!), side).toBeLessThan(distance(second!));
    }
  });
});
