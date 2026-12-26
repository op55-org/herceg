// Insets: panels drawn over another panel's plot, with scales of their own.
import { describe, expect, it } from "vitest";
import { time } from "../../src/data/column.ts";
import { type Table, table } from "../../src/data/table.ts";
import { axis } from "../../src/guides/options.ts";
import { estimateText } from "../../src/layout/text.ts";
import { columns, inset, panel } from "../../src/layout.ts";
import { bar } from "../../src/marks/bar.ts";
import { line } from "../../src/marks/line.ts";
import { pie } from "../../src/marks/pie.ts";
import { point } from "../../src/marks/point.ts";
import { rule } from "../../src/marks/rule.ts";
import { describeChart } from "../../src/model/describe.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { brushedRows } from "../../src/model/selected-rows.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { NO_PAGE } from "../../src/render/fallbacks.ts";
import { renderSvg } from "../../src/render/svg.ts";
import type { Panel, Rect, Scene, TextItem } from "../../src/scene/scene.ts";
import { building } from "../helpers/build.ts";
import { drawnLines } from "../helpers/guides.ts";
import { groupOn } from "../helpers/scales.ts";

const build = building(800, 600);

const data = table({
  t: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  v: [3, 5, 4, 8, 6, 7, 9, 4, 5, 6],
  k: ["a", "b", "a", "b", "a", "b", "a", "b", "a", "b"],
});
const marks = [
  line(data, { x: "t", y: "v", panel: "main" }),
  line(data, { x: "t", y: "v", panel: "zoom" }),
];
const zoomed = (options: Parameters<typeof inset>[1] = {}) =>
  panels(
    panel({ id: "main", title: "Main" }, [inset({ id: "zoom", x: { domain: [2, 4] } }, options)]),
  );
const byKey = (panels: readonly Panel[]) => Object.fromEntries(panels.map((p) => [p.key, p]));
const inside = (inner: Rect, outer: Rect) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width + 1e-9 &&
  inner.y + inner.height <= outer.y + outer.height + 1e-9;

describe("insets", () => {
  it("go over the parent's plot at its top right, 35% of it by default, in their box", () => {
    const { scene } = build({ marks, panels: zoomed() });
    const { main, zoom } = byKey(scene.panels);
    expect(scene.panels.map((p) => p.key)).toEqual(["main", "zoom"]);
    const box = zoom!.cover!;
    expect(inside(box, main!.plot)).toBe(true);
    // 8 px in from the parent plot's top right corner.
    expect(main!.plot.x + main!.plot.width - (box.x + box.width)).toBeCloseTo(8, 5);
    expect(box.y - main!.plot.y).toBeCloseTo(8, 5);
    expect(box.width).toBeCloseTo(main!.plot.width * 0.35, 5);
    expect(box.height).toBeCloseTo(main!.plot.height * 0.35, 5);
    // Its plot, titles, and axes are inside its box.
    expect(inside(zoom!.plot, box)).toBe(true);
  });

  it("take sizes in pixels or fractions, and places at positions with anchors", () => {
    const { scene } = build({
      marks,
      panels: zoomed({
        place: { at: { x: { fraction: 0 }, y: { fraction: 0 } }, anchor: "bottom-left" },
        width: { px: 300 },
        height: { fraction: 0.5 },
      }),
    });
    const { main, zoom } = byKey(scene.panels);
    const box = zoom!.cover!;
    expect(box.width).toBeCloseTo(300, 5);
    expect(box.height).toBeCloseTo(main!.plot.height * 0.5, 5);
    // Its bottom left corner at the plot's bottom left (fractional y counts from the bottom).
    expect(box.x).toBeCloseTo(main!.plot.x, 5);
    expect(box.y + box.height).toBeCloseTo(main!.plot.y + main!.plot.height, 5);
  });

  it("place at pixels or fractions of the chart, whatever its title and legend take", () => {
    const { scene } = build({
      marks,
      title: "Latency",
      panels: zoomed({
        place: {
          at: { x: { px: 100, frame: "chart" }, y: { fraction: 0.8, frame: "chart" } },
          anchor: "top-left",
        },
        width: { px: 200 },
        height: { px: 120 },
      }),
    });
    const box = byKey(scene.panels).zoom!.cover!;
    // Fractions along y count up from the chart's bottom (600 px tall).
    expect([box.x, box.y]).toEqual([100, 120]);
  });

  it("leave their parent drawing only around their boxes", () => {
    const { scene } = build({ marks, panels: zoomed() });
    const { main, zoom } = byKey(scene.panels);
    const visible = main!.visible!;
    expect(visible.length).toBeGreaterThan(0);
    const area = visible.reduce((sum, r) => sum + r.width * r.height, 0);
    const box = zoom!.cover!;
    expect(area).toBeCloseTo(main!.plot.width * main!.plot.height - box.width * box.height, 3);
    // Base panels draw first, then each inset over them.
    expect(scene.painted!.map((p) => p.key)).toEqual(["main", "zoom"]);
  });

  it("stay inside their parent's plot, refusing places outside it", () => {
    // Insets draw over their parent's data only; its axes, titles, and
    // legends, and other panels, stay clear of them.
    for (const place of [
      { at: { x: { fraction: 0.95 }, y: { fraction: 0.5 } }, anchor: "center" as const },
      { at: { x: { px: 0, frame: "chart" as const }, y: { px: 0, frame: "chart" as const } } },
    ])
      expect(() =>
        build({
          marks: [...marks, line(data, { x: "t", y: "v", panel: "next" })],
          panels: panels(
            columns(
              [1, 1],
              [
                panel("main", [inset({ id: "zoom" }, { place, width: { fraction: 0.6 } })]),
                panel("next"),
              ],
            ),
          ),
        }),
      ).toThrow(
        /inset "zoom" reaches outside its parent's plot (across|down); place it inside the plot, or make it smaller/,
      );
    // A box may end at the plot's edge, and not a fraction of a pixel past it.
    const ending = (offset: number) => () =>
      build({
        marks,
        panels: zoomed({
          place: { at: { x: { fraction: 1, offset }, y: { fraction: 1 } }, anchor: "top-right" },
        }),
      });
    expect(ending(0)).not.toThrow();
    expect(ending(0.4)).toThrow("reaches outside its parent's plot across");
    // The error names where the inset is.
    let path: string | undefined;
    try {
      build({
        marks,
        panels: zoomed({ place: { at: { x: { fraction: 1 }, y: { fraction: 1 } } } }),
      });
    } catch (error) {
      path = (error as { path?: string }).path;
    }
    expect(path).toBe("layout.insets[0]");
    // Places of numbers that are not finite are refused where they are.
    expect(() =>
      build({ marks, panels: zoomed({ place: { at: { x: { px: Number.NaN }, y: { px: 0 } } } }) }),
    ).toThrow("layout.insets[0].place.at.x.px: expected a finite number; received NaN");
    expect(() =>
      build({
        marks,
        panels: zoomed({ place: { inside: "top-left", inset: Number.POSITIVE_INFINITY } }),
      }),
    ).toThrow("layout.insets[0].place.inset: expected pixels of at least 0; received Infinity");
  });

  it("cover their parent's annotations as they cover its data", () => {
    const { scene } = build({
      marks: [...marks, rule({ y: 5, label: "target", panel: "main", stroke: "#ff0000" })],
      panels: zoomed(),
    });
    const main = byKey(scene.panels).main!;
    const at = scene.panels.indexOf(main);
    // Drawn beyond its plot's cut, the rule keeps out of the inset's box:
    // to the chart without it, as rectangles that do not overlap it.
    const svg = renderSvg(scene);
    const box = byKey(scene.panels).zoom!.cover!;
    const overlaps = (r: Rect) =>
      r.x < box.x + box.width &&
      box.x < r.x + r.width &&
      r.y < box.y + box.height &&
      box.y < r.y + r.height;
    expect(main.keep!.length).toBeGreaterThan(0);
    expect(main.keep!.some(overlaps)).toBe(false);
    const area = main.keep!.reduce((sum, r) => sum + r.width * r.height, 0);
    expect(area).toBeCloseTo(scene.width * scene.height - box.width * box.height, 3);
    expect(svg).toMatch(new RegExp(`<g clip-path="url\\(#[^)]*-keep-${at}\\)">[^]*#ff0000`));
  });

  it("keep their axes' labels inside their boxes, whatever their size, direction, and neighbors", () => {
    const wide = table({ t: [0, 1000], v: [0, 1000] });
    const boxed = (scene: Scene) => {
      for (const { key, cover, axes } of scene.panels.filter((p) => p.cover)) {
        const box = cover!;
        for (const { scale, ticks, paints } of axes) {
          const { css, size } = paints.label;
          expect(ticks.length, key).toBeGreaterThan(1);
          for (const { position, label } of ticks) {
            // x labels centered on their ticks across, y labels down.
            const half = scale === "x" ? estimateText(label, css) / 2 : size / 2;
            const [lo, hi] =
              scale === "x" ? [box.x, box.x + box.width] : [box.y, box.y + box.height];
            expect(position - half, `${key} ${scale} ${label}`).toBeGreaterThanOrEqual(lo - 0.5);
            expect(position + half, `${key} ${scale} ${label}`).toBeLessThanOrEqual(hi + 0.5);
          }
        }
      }
    };
    // With the static compilers, which write labels by functions.
    const on = (
      insets: ReturnType<typeof inset>[],
      width = 800,
      guides: ChartConfig["guides"] = [],
    ) => {
      const model = new ChartModel(
        {
          locale: "en-US",
          timeZone: "UTC",
          guides,
          marks: [
            "main",
            ...insets.map(({ panel }) => (typeof panel === "string" ? panel : panel.id!)),
          ].map((panel) => line(wide, { x: "t", y: "v", panel })),
          panels: panels(panel("main", insets)),
        },
        NO_PAGE,
        staticCompilers(),
      );
      model.setSize(width, 600, 1);
      return model.scene(estimateText);
    };
    // Side by side, 2 px apart.
    const at = (px: number) =>
      inset(`at-${px}`, {
        place: { at: { x: { px }, y: { px: 10 } } },
        width: { px: 200 },
        height: { px: 160 },
      });
    boxed(on([at(10), at(212)]));
    // Large y labels over small x labels.
    const box = { width: { px: 350 }, height: { px: 250 } };
    boxed(on([inset({ id: "big", y: { style: { tickLabel: { fontSize: 60 } } } }, box)]));
    // A layer of larger labels the guides list, as drawn.
    const layer = {
      id: "ends",
      ticks: { values: [0, 1000] },
      style: { tickLabel: { fontSize: 60 } },
    };
    const layered = on(
      [inset({ id: "layered", x: { show: false } }, { width: { px: 250 }, height: { px: 200 } })],
      800,
      [axis({ scale: "y", layers: [layer] })],
    );
    // Every line of text drawn, down: its box, or its glyphs about its middle.
    const drawnIn = (scene: Scene, key: string) => {
      const { cover, axes } = byKey(scene.panels)[key]!;
      const texts = drawnLines(
        axes
          .flatMap(({ items }) => items)
          .filter((item): item is TextItem => item.type === "text" && item.angle === 0),
      );
      for (const { y, paint, text, box } of texts) {
        const [top, bottom] = box
          ? [box.y, box.y + box.height]
          : [y - paint.size / 2, y + paint.size / 2];
        expect(top, `${key} ${text}`).toBeGreaterThanOrEqual(cover!.y - 0.5);
        expect(bottom, `${key} ${text}`).toBeLessThanOrEqual(cover!.y + cover!.height + 0.5);
      }
      return texts;
    };
    expect(drawnIn(layered, "layered").some(({ paint }) => paint.size === 60)).toBe(true);
    // The guides' y axis on the right only, its labels of several lines
    // (a line each).
    const day = 86_400_000;
    const dates = table({ t: time([0, 30 * day]), v: time([0, 400 * day]) });
    const lines = {
      id: "lines",
      ticks: { values: [0, 400 * day] },
      format: { time: "%d\n%b\n%Y" },
      style: { tickLabel: { fontSize: 24 } },
    };
    const rightOf = (height: number) => {
      const model = new ChartModel(
        {
          locale: "en-US",
          timeZone: "UTC",
          guides: [axis({ scale: "y", place: { side: "right" }, layers: [lines] })],
          marks: ["main", "right"].map((panel) => line(dates, { x: "t", y: "v", panel })),
          panels: panels(
            panel("main", [
              inset(
                { id: "right", x: { show: false } },
                { width: { px: 350 }, height: { px: height } },
              ),
            ]),
          ),
        },
        NO_PAGE,
        staticCompilers(),
      );
      model.setSize(800, 600, 1);
      return model;
    };
    const right = rightOf(200).scene(estimateText);
    expect(drawnIn(right, "right").filter(({ paint }) => paint.size === 24).length).toBe(6);
    // A label taller than the box is refused, as a layout that does not fit.
    expect(() => rightOf(80).scene(estimateText)).toThrow(
      /^chart guides\[0\]\.layers\[0\]: a label 9\d px tall does not fit the \d+ px down it stays inside; make the chart or inset taller/,
    );
    // x running down, the first label on the right.
    const reversed = { id: "down", x: { domain: [1000, 0] as const }, y: { show: false } };
    boxed(on([inset(reversed, { width: { px: 200 } })]));
  });

  it("leave out of a lasso's rows what they cover of their parent", () => {
    const spread = table({
      x: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
      y: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
    });
    const { model } = build({
      marks: [
        point(spread, { x: "x", y: "y", panel: "main" }),
        line(data, { x: "t", y: "v", panel: "zoom" }),
      ],
      panels: zoomed({ width: { fraction: 0.5 }, height: { fraction: 0.5 } }),
    });
    const main = model.panels().find(({ key }) => key === "main")!;
    const box = model.panels().find(({ key }) => key === "zoom")!.cover!;
    const covered = (row: number) => {
      const [px, py] = [main.x.map(row), main.y.map(row)];
      return px >= box.x && px <= box.x + box.width && py >= box.y && py <= box.y + box.height;
    };
    const all = [
      [-1, -1],
      [10, -1],
      [10, 10],
      [-1, 10],
    ] as const;
    const owner = { scales: [model.instance(`x ${groupOn(main, "x")}`)], panels: ["main"] };
    const rows = brushedRows(
      model,
      spread as unknown as Table,
      { x: null, y: null, lasso: all },
      owner,
    );
    const selected = rows?.kind === "rows" ? Array.from(rows.rows.positions()) : [];
    const expected = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].filter((row) => !covered(row));
    expect(expected.length).toBeLessThan(10);
    expect(selected).toEqual(expected);
  });

  it("have categories and scale types of their own where the chart's scales are one", () => {
    const kinds = table({ k: ["a", "b", "c", "d"], v: [1, 2, 3, 4], t: [0, 1, 2, 3] });
    const parent = table({ k: ["a", "b"], v: [1, 2], t: [0, 1] });
    const inner = table({ k: ["c", "d"], v: [3, 4], t: [2, 3] });
    const { model } = build({
      marks: [
        bar(parent, { x: "k", y: "v", panel: "main" }),
        bar(inner, { x: "k", y: "v", panel: "zoom" }),
      ],
      // Two ends cannot order categories: the inset takes none.
      panels: panels(panel({ id: "main", title: "Main" }, [inset({ id: "zoom" })])),
      x: { scope: "chart" },
    });
    const [main, zoom] = model.panels();
    expect([main!.x.domain[1] - main!.x.domain[0], zoom!.x.domain[1] - zoom!.x.domain[0]]).toEqual([
      2, 2,
    ]);
    // Numbers along y in the parent, categories in the inset.
    expect(() =>
      build({
        marks: [
          line(kinds, { x: "t", y: "v", panel: "main" }),
          point(kinds, { x: "t", y: "k", panel: "zoom" }),
        ],
        panels: zoomed(),
        y: { scope: "chart" },
      }),
    ).not.toThrow();
  });

  it("cover their parent's plot for the pointer while the chart has them", () => {
    const { model, scene } = build({ marks, panels: zoomed() });
    const box = byKey(scene.panels).zoom!.cover!;
    const [x, y] = [box.x + box.width / 2, box.y + box.height / 2];
    expect(model.coveredAt("main", x, y)).toBe(true);
    expect(model.coveredAt("zoom", x, y)).toBe(false);
    // Without subplots, nothing is covered; what the layout placed goes with it.
    model.update({ locale: "en-US", timeZone: "UTC", marks: [line(data, { x: "t", y: "v" })] });
    model.scene(estimateText);
    expect(model.coveredAt("main", x, y)).toBe(false);
  });

  it("have x scales of their own, also where the chart's x is one scale", () => {
    for (const x of [undefined, { scope: "chart" as const }]) {
      const { model } = build({ marks, panels: zoomed(), ...(x && { x }) });
      const [main, zoom] = model.panels();
      expect(zoom!.x.domain).toEqual([2, 4]);
      expect(main!.x.domain[0]).toBeLessThanOrEqual(0);
      expect(groupOn(main!, "x")).not.toBe(groupOn(zoom!, "x"));
    }
    // The chart's x keeps its name, so a view without a panel zooms it and not the inset.
    const { model } = build({ marks, panels: zoomed(), x: { scope: "chart" } });
    const [main, zoom] = model.panels();
    expect(groupOn(main!, "x")).toBe("");
    expect(groupOn(zoom!, "x")).not.toBe("");
  });

  it("draw an indicator of their ranges on the parent, with connectors", () => {
    const { scene } = build({ marks, panels: zoomed({ indicator: true }) });
    const { main } = byKey(scene.panels);
    // Over the parent's data: a box around the inset's ranges and two lines to its corners.
    expect(main!.marks.map((mark) => mark.kind)).toEqual(["line", "shapes"]);
    const box = renderSvg(scene).match(/<path d="(M[^"]*Z)(M[^"]*)"[^>]*stroke="([^"]+)"/);
    expect(box?.[2]?.match(/M/g)?.length).toBe(2);
    // None for ranges the parent does not show, on either side; one for a part shown.
    const kinds = (domain: readonly [number, number]) =>
      byKey(
        build({
          marks,
          panels: panels(
            panel("main", [inset({ id: "zoom", x: { domain } }, { indicator: true })]),
          ),
        }).scene.panels,
      ).main!.marks.map((mark) => mark.kind);
    expect(kinds([-200, -100])).toEqual(["line"]);
    expect(kinds([100, 200])).toEqual(["line"]);
    expect(kinds([-5, 3])).toEqual(["line", "shapes"]);
  });

  it("refuse an indicator between axes that do not share coordinates", () => {
    const shares = table({ k: ["a", "b"], n: [1, 2] });
    expect(() =>
      build({
        marks: [
          line(data, { x: "t", y: "v", panel: "main" }),
          pie(shares, { category: "k", value: "n", panel: "zoom" }),
        ],
        panels: panels(
          [{ id: "main" }, { id: "zoom" }],
          panel("main", [inset("zoom", { indicator: true })]),
        ),
      }),
    ).toThrow(
      /layout.insets\[0\].indicator: parent and inset must use compatible continuous x and y coordinates/,
    );
  });

  it("refuse a box too small for their titles and axes, saying how to fix it", () => {
    expect(() =>
      build({ marks, panels: zoomed({ width: { px: 40 }, height: { px: 30 } }) }),
    ).toThrow(
      /layout.insets\[0\]: inset "zoom" needs \d+ px down for its plot, title, and axes, and has 30 px; make it larger or hide its axes/,
    );
  });

  it("are named for people as insets of their parents, and read after them", () => {
    const { model } = build({ marks, panels: zoomed() });
    expect(model.allPanels().map(({ label }) => label)).toEqual(["Main", "zoom, inset of Main"]);
    expect(describeChart(model)).toContain("Panels: Main, zoom, inset of Main.");
  });

  it("cover the panels drawn before them under the pointer, in the order they are drawn", () => {
    const { model, scene } = build({ marks, panels: zoomed() });
    const { main, zoom } = byKey(scene.panels);
    const center = (r: Rect) => [r.x + r.width / 2, r.y + r.height / 2] as const;
    expect(model.coveredAt("main", ...center(zoom!.plot))).toBe(true);
    expect(model.coveredAt("zoom", ...center(zoom!.plot))).toBe(false);
    // Over the inset's box outside its plot, too.
    const box = zoom!.cover!;
    expect(model.coveredAt("main", box.x + 1, box.y + box.height - 1)).toBe(true);
    expect(model.coveredAt("main", main!.plot.x + 4, main!.plot.y + main!.plot.height - 4)).toBe(
      false,
    );
  });

  it("go in panels of cells, and are drawn in every renderer's output", () => {
    const layout = columns([2, 1], [panel("main", [inset("zoom")]), panel("side")]);
    const { scene } = build({
      marks: [...marks, line(data, { x: "t", y: "v", panel: "side" })],
      panels: panels(
        [{ id: "main" }, { id: "zoom", x: { domain: [2, 4] } }, { id: "side" }],
        layout,
      ),
    });
    expect(scene.panels.map((p) => p.key)).toEqual(["main", "zoom", "side"]);
    const svg = renderSvg(scene);
    // Each panel's data in its own clip, and what the parent draws beyond
    // it in another; the inset's box covers what is under it.
    expect(svg.match(/<clipPath/g)?.length).toBe(4);
  });
});
