// A color ramp's legend in a browser: drawn inside the chart at every width
// and in every place, in SVG and Canvas charts alike, from the first frame
// on, as static output draws it.
import "./interactive.ts";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { measurer } from "../../src/dom/measurers.ts";
import { legend } from "../../src/guides/options.ts";
import { columns, panel, panels } from "../../src/layout.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { renderToSVG } from "../../src/render/static.ts";
import type { Place } from "../../src/spec/place.ts";

// The widths of its texts say which form a legend takes, so the page draws
// them in a font of its own: the systems' sans-serif fonts differ by more
// than the room between two forms.
beforeAll(async () => {
  const file = await fetch(new URL("../fixtures/pdf-fonts/sans.ttf", import.meta.url));
  const face = new FontFace("Fixture", await file.arrayBuffer());
  document.fonts.add(await face.load());
});

const charts: Chart[] = [];
afterEach(() => {
  for (const chart of charts.splice(0)) {
    const host = chart.root.parentElement;
    chart.destroy();
    host?.remove();
  }
});

const cells = table({
  day: ["Mon", "Tue", "Mon", "Tue"],
  site: ["a", "a", "b", "b"],
  total: [4120, 90000, 200000, 412300.5],
});

const options = (renderer: "svg" | "canvas", place?: Place): ChartOptions => ({
  renderer,
  animation: false,
  locale: "en-US",
  theme: { style: { text: { font: "Fixture, sans-serif" } } },
  marks: [heatmap(cells, { x: "day", y: "site", color: "total", label: "Sum of Total" })],
  ...(place && { legend: { place } }),
});

function mount(
  given: ChartOptions,
  width: number,
  height = 240,
): { chart: Chart; host: HTMLElement } {
  const host = document.createElement("div");
  host.style.cssText = `position:fixed;left:0;top:0;width:${width}px;height:${height}px`;
  document.body.append(host);
  const chart = createChart(host, given);
  charts.push(chart);
  chart.render();
  return { chart, host };
}

/**
 * Gives a chart's host another size, and waits for the frame that draws the
 * chart at it, legend and all. It asks for frames: WebKit on Linux makes
 * none, and so tells no observer of the size, where reading the layout has
 * left it nothing to paint.
 */
async function resize(chart: Chart, host: HTMLElement, width: number, height: number) {
  host.style.width = `${width}px`;
  host.style.height = `${height}px`;
  const drawn = () => chart.root.clientWidth === width && chart.root.clientHeight === height;
  for (let frames = 0; frames < 60 && !drawn(); frames++)
    await new Promise((done) => requestAnimationFrame(done));
  expect([chart.root.clientWidth, chart.root.clientHeight]).toEqual([width, height]);
}

/** A text of the legend or its ramp: where it starts or ends as written, and the edges it is painted to. */
interface Painted {
  what: string;
  x: number;
  y: number;
  left: number;
  right: number;
  middle: number;
}

/**
 * The legend's texts and ramp as `root` paints them, a live chart, whose SVG
 * layers start at its corner, or static output. Texts reach as far as their
 * advances, as Firefox's boxes of text reach a few pixels past them.
 */
function painted(root: Element): Painted[] {
  const at = (element: Element, name: string) => Number(element.getAttribute(name));
  // The title may be cut.
  const texts = [...root.querySelectorAll<SVGTextElement>("svg text")].filter((text) =>
    /^(Sum.*|4,120|412,300.5)$/.test(text.textContent ?? ""),
  );
  const ramps = [...root.querySelectorAll<SVGRectElement>('svg rect[fill^="url("]')];
  return [
    ...texts.map((text) => {
      const [x, y, length] = [at(text, "x"), at(text, "y"), text.getComputedTextLength()];
      const end = text.getAttribute("text-anchor") === "end";
      const left = end ? x - length : x;
      const box = text.getBBox();
      return {
        what: `${text.textContent} ${end ? "ending" : "starting"}`,
        x,
        y,
        left,
        right: left + length,
        middle: box.y + box.height / 2,
      };
    }),
    ...ramps.map((ramp) => {
      const [x, y, width] = [at(ramp, "x"), at(ramp, "y"), at(ramp, "width")];
      return {
        what: "ramp",
        x,
        y,
        left: x,
        right: x + width,
        middle: y + at(ramp, "height") / 2,
      };
    }),
  ];
}

/** Every part of the legend in a chart `width` by `height`. */
function expectInside(parts: readonly Painted[], width: number, height: number) {
  expect(parts).toHaveLength(4);
  for (const { left, right, middle } of parts) {
    expect(left).toBeGreaterThanOrEqual(8 - 2);
    expect(right).toBeLessThanOrEqual(width - 8 + 2);
    expect(middle).toBeGreaterThanOrEqual(5);
    expect(middle).toBeLessThanOrEqual(height - 5);
  }
}

const PLACES: (Place | undefined)[] = [
  undefined,
  { side: "bottom", align: "center" },
  { side: "left" },
  { side: "right" },
  { inside: "top-right" },
];

describe("a color ramp's legend", () => {
  for (const renderer of ["svg", "canvas"] as const) {
    it.each(PLACES)(
      `is painted inside the chart, where static output paints it (${renderer}, %j)`,
      (place) => {
        const measureText = measurer(document);
        for (const [width, height] of [
          [480, 240],
          [300, 240],
          [240, 240],
          [160, 240],
          [480, 80],
          [480, 50],
          [264, 56],
        ] as const) {
          const given = options(renderer, place);
          const live = painted(mount(given, width, height).chart.root);
          expectInside(live, width, height);
          const page = document.createElement("div");
          page.style.cssText = "position:fixed;left:0;top:0";
          page.innerHTML = renderToSVG({ ...given, width, height }, { measureText });
          document.body.append(page);
          const still = painted(page);
          page.remove();
          expect(still.map(({ what }) => what)).toEqual(live.map(({ what }) => what));
          still.forEach((part, i) => {
            for (const edge of ["x", "y", "left", "right", "middle"] as const)
              expect(part[edge]).toBeCloseTo(live[i]![edge], 1);
          });
        }
      },
    );

    it.each(["left", "right"] as const)(
      `goes on fewer lines beside a panel in a chart too short for its stack (${renderer}, %s)`,
      async (side) => {
        const marks = [
          heatmap(cells, {
            x: "day",
            y: "site",
            color: "total",
            label: "Sum of Total",
            panel: "p",
          }),
        ];
        const guides = [legend({ panel: "p", place: { side, scope: "panel" } })];
        const { chart, host } = mount(
          { ...options(renderer), marks, panels: panels(panel("p")), guides },
          480,
          80,
        );
        await chart.loading;
        chart.render();
        const short = painted(chart.root);
        expectInside(short, 480, 80);
        // The ramp is shorter between the values than over them.
        const ramp = () => {
          const { left, right } = painted(chart.root).find(({ what }) => what === "ramp")!;
          return right - left;
        };
        expect(ramp()).toBeLessThan(120);
        await resize(chart, host, 480, 240);
        expect(ramp()).toBe(120);
        expectInside(painted(chart.root), 480, 240);
        await resize(chart, host, 480, 80);
        expect(painted(chart.root)).toEqual(short);
      },
    );

    it(`gives subplots short of width its own, and goes where that is not enough (${renderer})`, async () => {
      const four = ["p", "q", "r", "s"];
      const given: ChartOptions = {
        ...options(renderer),
        marks: four.map((id) =>
          heatmap(cells, { x: "day", y: "site", color: "total", label: "Sum of Total", panel: id }),
        ),
        panels: panels(
          columns(
            [1, 1, 1, 1],
            four.map((id) => panel(id)),
          ),
        ),
        guides: [legend({ place: { side: "right" }, maxShare: 0.5 })],
      };
      const { chart, host } = mount(given, 560, 140);
      await chart.loading;
      chart.render();
      const wide = painted(chart.root);
      expectInside(wide, 560, 140);
      const ramp = () => {
        const found = painted(chart.root).find(({ what }) => what === "ramp");
        return found ? found.right - found.left : 0;
      };
      expect(ramp()).toBe(120);
      await resize(chart, host, 410, 140);
      expect(ramp()).toBeGreaterThan(0);
      expect(ramp()).toBeLessThan(110);
      expectInside(painted(chart.root), 410, 140);
      await resize(chart, host, 340, 140);
      expect(painted(chart.root)).toEqual([]);
      await resize(chart, host, 560, 140);
      expect(painted(chart.root)).toEqual(wide);
    });

    it.each([480, 240])(
      `is drawn where it stays before its guides load, and follows the chart's width (${renderer}, %d)`,
      async (width) => {
        const other = 720 - width;
        const { chart, host } = mount(options(renderer), width);
        const first = painted(chart.root);
        expectInside(first, width, 240);
        await chart.loading;
        chart.render();
        expect(painted(chart.root)).toEqual(first);
        const resized = painted(mount(options(renderer), other).chart.root);
        await resize(chart, host, other, 240);
        expect(painted(chart.root)).toEqual(resized);
        await resize(chart, host, width, 240);
        expect(painted(chart.root)).toEqual(first);
      },
    );
  }
});
