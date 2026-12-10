// Log color ramps drawn live: 10 takes the middle of a [1, 100] ramp in
// SVG and on canvas alike, and a cell at zero is neither painted nor
// pointed at.
import "./interactive.ts";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import { heatmap } from "../../src/marks/heatmap.ts";
import { xScale, yScale } from "../helpers/scales.ts";
import { modelOf } from "./helpers.ts";

let host: HTMLDivElement;
beforeEach(() => {
  host = document.createElement("div");
  host.style.cssText = "width:600px;height:300px";
  document.body.append(host);
});
afterEach(() => host.remove());

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const cells = table({ x: ["a", "b", "c", "d"], y: ["r", "r", "r", "r"], v: [0, 1, 10, 100] });
const options = {
  x: "x",
  y: "y",
  color: "v",
  colors: ["#000000", "#ffffff"],
  colorType: "log",
} as const;

function hover(target: Element, x: number, y: number) {
  const rect = target.getBoundingClientRect();
  target.dispatchEvent(
    new PointerEvent("pointermove", {
      bubbles: true,
      clientX: rect.left + x,
      clientY: rect.top + y,
    }),
  );
}

const tooltipOf = (root: Element) =>
  [...root.children].find(
    (el) => el.tagName === "DIV" && (el as HTMLElement).style.pointerEvents === "none",
  ) as HTMLElement;

describe("log color ramps drawn live", () => {
  it("fill SVG cells by their logarithm, leaving the cell at zero out", () => {
    const chart = createChart(host, {
      renderer: "svg",
      legend: false,
      marks: [heatmap(cells, options)],
    });
    chart.render();
    const fills = [...chart.root.querySelectorAll("rect[fill]")]
      .map((rect) => rect.getAttribute("fill"))
      .filter((fill) => /^#[0-9a-f]{6}$/.test(fill!));
    expect(fills).toEqual(expect.arrayContaining(["#000000", "#808080", "#ffffff"]));
    chart.destroy();
  });

  it("paint canvas cells by their logarithm: 10 the middle gray, zero clear", async () => {
    const chart = createChart(host, {
      renderer: "canvas",
      legend: false,
      theme: { tokens: { background: "transparent" } },
      marks: [heatmap(cells, options)],
    });
    chart.render();
    await frame();
    const canvas = chart.root.querySelector("canvas")!;
    const ratio = canvas.width / canvas.clientWidth;
    const xs = xScale(modelOf(chart))!;
    const ys = yScale(modelOf(chart))!;
    const at = (category: number) =>
      canvas
        .getContext("2d")!
        .getImageData(Math.floor(xs.map(category) * ratio), Math.floor(ys.map(0) * ratio), 1, 1)
        .data;
    expect([...at(2)]).toEqual([128, 128, 128, 255]);
    expect(at(1)[0]).toBe(0);
    expect(at(3)[0]).toBe(255);
    // The cell at zero has no paint, and nothing under the pointer.
    expect(at(0)[3]).toBe(0);
    hover(chart.root, xs.map(0), ys.map(0));
    await frame();
    expect(tooltipOf(chart.root).style.display).not.toBe("block");
    hover(chart.root, xs.map(2), ys.map(0));
    await frame();
    expect(tooltipOf(chart.root).textContent).toContain("10");
    chart.destroy();
  });
});
