// Chart titles wrap to the chart's width in the browser: live in SVG and
// Canvas at the same places as static SVG measuring with the page's
// measurer, again as the chart is resized, their whole text naming it.
import "./interactive.ts";
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import type { ChartOptions } from "../../src/dom/chart.ts";
import { measurer } from "../../src/index.ts";
import { bar } from "../../src/marks/bar.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { TitleSpec } from "../../src/spec/spec.ts";
import { mounting } from "./mounted.ts";

const NOVI =
  "Orders by status and channel for every region that reported in the last twelve months, net of returns";
const HEIGHT = 300;

const options = (renderer: "svg" | "canvas", title: string | TitleSpec): ChartOptions => ({
  renderer,
  animation: false,
  title,
  marks: [bar(table({ x: category(["A", "B"]), v: [1, 2] }), { x: "x", y: "v" })],
});

const mount = mounting(600, HEIGHT);

/** The lines of a title drawn in `svg` (markup or a chart's layer), found by its start. */
function titleLines(root: ParentNode, start: string): string[] | undefined {
  const text = [...root.querySelectorAll("text")].find(
    (element) =>
      element.getAttribute("font-size") === "15" && element.textContent?.startsWith(start),
  );
  if (!text) return undefined;
  const spans = [...text.querySelectorAll("tspan")].map((span) => span.textContent ?? "");
  return spans.length ? spans : [text.textContent ?? ""];
}

const parsed = (svg: string) => new DOMParser().parseFromString(svg, "image/svg+xml");

describe("chart titles", () => {
  it("wrap live in SVG and Canvas where static SVG with the page's measurer does", async () => {
    for (const width of [260, 480, 900]) {
      const measureText = measurer(document);
      const exported = titleLines(
        parsed(renderToSVG({ ...options("svg", NOVI), width, height: HEIGHT }, { measureText })),
        "Orders",
      )!;
      expect(exported.length, `${width}`).toBeGreaterThan(0);
      for (const renderer of ["svg", "canvas"] as const) {
        const chart = await mount(options(renderer, NOVI), width);
        expect(titleLines(chart.root, "Orders"), `${renderer} ${width}`).toEqual(exported);
        // Each line fits the chart's width inside its edges.
        const font = chart.root.querySelector("text[font-size='15']")!;
        for (const span of font.querySelectorAll("tspan"))
          expect((span as SVGTSpanElement).getComputedTextLength()).toBeLessThanOrEqual(
            width - 16 + 1,
          );
        chart.root.parentElement?.remove();
        chart.destroy();
      }
    }
  });

  it("wrap again as the chart is resized, giving their room back", async () => {
    const chart = await mount(options("svg", NOVI), 1600);
    const wide = chart.getPanels()[0]!.plot;
    expect(titleLines(chart.root, "Orders")).toEqual([NOVI]);
    // Drawn now, at its container's size, not once a frame observes it.
    const resize = (width: number) => {
      chart.root.parentElement!.style.width = `${width}px`;
      chart.render();
    };
    resize(420);
    expect(titleLines(chart.root, "Orders")).toHaveLength(2);
    const narrow = chart.getPanels()[0]!.plot;
    expect(narrow.y).toBeGreaterThan(wide.y);
    resize(1600);
    expect(titleLines(chart.root, "Orders")).toEqual([NOVI]);
    expect(chart.getPanels()[0]!.plot.y).toBe(wide.y);
    // The whole title names the chart, however it is drawn.
    expect(chart.root.getAttribute("aria-label")).toBe(NOVI);
  });
});
