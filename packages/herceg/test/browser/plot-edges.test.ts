// Strokes at a plot's edges in the live renderers: the canvas painter and
// the live SVG layer cut to the plot reaching past fitted axes' ends by
// half the widest stroke, and at the plot where a domain is set.
import { afterEach, describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { SvgLayer } from "../../src/dom/svg-layer.ts";
import { estimateText } from "../../src/layout/text.ts";
import { inset, panel } from "../../src/layout.ts";
import { line } from "../../src/marks/line.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { panels } from "../../src/model/panels.ts";
import { paintCanvas } from "../../src/render/canvas.ts";
import { staticCompilers } from "../../src/render/compilers.ts";

// A 6 px line whose middle observation is its highest, at the plot's top.
const rows = table({ x: [0, 1, 2], y: [1, 3, 1] });
const sceneOf = (config: Partial<ChartConfig>) => {
  const model = new ChartModel({
    marks: [line(rows, { x: "x", y: "y", strokeWidth: 6, stroke: "#000000" })],
    y: { nice: false },
    ...config,
  });
  model.setSize(300, 200, 1);
  const scene = model.scene(estimateText);
  return { ...scene, theme: { ...scene.theme, background: "transparent" } };
};

let host: HTMLDivElement | undefined;
afterEach(() => host?.remove());

describe("strokes at a plot's edges", () => {
  it("keeps an inset parent's background inside its plot while strokes have room outside", () => {
    const scene = sceneOf({
      marks: [line(rows, { x: "x", y: "y", strokeWidth: 6, stroke: "#000000", panel: "main" })],
      panels: panels(panel("main", [inset({ id: "zoom" }, { place: { inside: "bottom-right" } })])),
      theme: { style: { plot: { fill: "#00ff00" } } },
    });
    const canvas = document.createElement("canvas");
    paintCanvas(canvas, scene);
    const { plot } = scene.panels[0]!;
    const y = Math.round(plot.y + plot.height / 2);
    const context = canvas.getContext("2d")!;
    expect(context.getImageData(Math.round(plot.x) - 2, y, 1, 1).data[3]).toBe(0);
    expect(context.getImageData(Math.round(plot.x) + 2, y, 1, 1).data[3]).toBe(255);
  });

  it.each(["facet", "inset"])("keeps the fitted stroke above the plot with a %s", (kind) => {
    const config: ChartConfig =
      kind === "facet"
        ? {
            marks: [
              line(table({ x: [0, 1, 2], y: [1, 3, 1], f: ["A", "A", "A"] }), {
                x: "x",
                y: "y",
                strokeWidth: 6,
                stroke: "#000000",
              }),
              line(table({ x: [0, 1], y: [0, 1], f: ["B", "B"] }), {
                x: "x",
                y: { field: "y", scale: "depth" },
              }),
            ],
            scales: { depth: { type: "linear", domain: [0, 1] } },
            facet: facet("f"),
            x: { scope: "panel" },
            y: { scope: "panel", nice: false },
          }
        : {
            marks: [
              line(rows, { x: "x", y: "y", strokeWidth: 6, stroke: "#000000", panel: "main" }),
            ],
            panels: panels(
              panel("main", [inset({ id: "zoom" }, { place: { inside: "bottom-right" } })]),
            ),
            y: { nice: false },
          };
    const model = new ChartModel(config, undefined, staticCompilers());
    model.setSize(600, 300, 1);
    const drawn = model.scene(estimateText);
    const scene = { ...drawn, theme: { ...drawn.theme, background: "transparent" } };
    const canvas = document.createElement("canvas");
    paintCanvas(canvas, scene);
    const { plot } = scene.panels[0]!;
    const x = Math.round(plot.x + plot.width / 2);
    expect(
      canvas.getContext("2d")!.getImageData(x, Math.round(plot.y) - 2, 1, 1).data[3],
    ).toBeGreaterThan(0);
    const layer = new SvgLayer(document, "edges");
    layer.render(scene, { marks: true });
    const cut = layer.svg.querySelector("clipPath rect")!;
    expect(Number(cut.getAttribute("y"))).toBeCloseTo(plot.y - 3, 6);
  });

  it("paint whole on canvas at a fitted end, and cut at a set one", () => {
    const alphaAbove = (config: Partial<ChartConfig>) => {
      const scene = sceneOf(config);
      const canvas = document.createElement("canvas");
      paintCanvas(canvas, scene);
      const { plot } = scene.panels[0]!;
      const x = Math.round(plot.x + plot.width / 2);
      // 2 px above the plot: within the stroke's outer half.
      return canvas.getContext("2d")!.getImageData(x, Math.round(plot.y) - 2, 1, 1).data[3]!;
    };
    expect(alphaAbove({})).toBeGreaterThan(0);
    expect(alphaAbove({ y: { domain: [1, 3] } })).toBe(0);
  });

  it("cut the live SVG layer's plot at the room the scene gives it", () => {
    const layer = new SvgLayer(document, "edges");
    host = document.createElement("div");
    host.append(layer.svg);
    document.body.append(host);
    const scene = sceneOf({});
    layer.render(scene, { marks: true });
    const { plot, clip } = scene.panels[0]!;
    expect(clip).toEqual({
      x: plot.x - 3,
      y: plot.y - 3,
      width: plot.width + 6,
      height: plot.height + 6,
    });
    const cut = layer.svg.querySelector("[clip-path]")!.getAttribute("clip-path")!;
    expect(cut).toMatch(new RegExp(`^path\\("M${clip!.x} ${clip!.y}`));
  });
});
