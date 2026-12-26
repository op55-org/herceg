// Log axes' ticks in a browser: live SVG and Canvas charts draw the labelled
// ticks' text alone, and static SVG and PDF draw what the live chart does.
import "./interactive.ts";
import { describe, expect } from "vitest";
import { table } from "../../src/data/table.ts";
import type { ChartOptions } from "../../src/dom/chart.ts";
import { measurer } from "../../src/dom/measurers.ts";
import { line } from "../../src/marks/line.ts";
import { renderToPDF } from "../../src/pdf.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { contractTest } from "../helpers/contracts.ts";
import { mounting } from "./mounted.ts";
import { pageOf, textsOf } from "./pdf.ts";

/** The labels a PDF writes, in order: its text's ×, as its fonts encode it, written so. */
const labelsIn = async (pdf: Uint8Array) =>
  textsOf(await pageOf(pdf)).map((text) => text.replaceAll("\\327", "×"));

const mount = mounting();

// Study B1's axis: a fixed domain [1/k, k], d3's count, and the "×" format.
const k = 6.54;
const b1 = (renderer: "svg" | "canvas"): ChartOptions => ({
  renderer,
  animation: false,
  locale: "en-US",
  marks: [line(table({ t: [0, 10], v: [1 / k, k] }), { x: "t", y: "v" })],
  y: {
    type: "log",
    domain: [1 / k, k],
    nice: false,
    ticks: 10,
    format: (value: number) => `${value}×`,
  },
});

describe("log ticks", () => {
  contractTest(
    "axis.log-ticks.export",
    async () => {
      for (const renderer of ["svg", "canvas"] as const) {
        const options = b1(renderer);
        const chart = await mount(options, 928, 600);
        const texts = [...chart.root.querySelectorAll("svg text")].map((t) => t.textContent);
        expect(texts).toContain("0.7×");
        expect(texts).toContain("1×");
        // 0.8 and 0.9 keep their grid lines, without labels.
        expect(texts).not.toContain("0.8×");
        expect(texts).not.toContain("");
        const live = chart.toSVG();
        expect(live).not.toMatch(/>0\.9×<\/text>/);
        // Ids apart: a chart's export names its own. Static options measure
        // with the browser's fonts, as the live chart does; built-in metrics
        // match them on some machines only.
        const svg = (text: string) => text.replace(/herceg-(svg-)?\d+-(export-)?/g, "");
        const measureText = measurer(document);
        expect(svg(renderToSVG({ ...options, width: 928, height: 600 }, { measureText }))).toBe(
          svg(live),
        );
        // Static PDF measures text with its own fonts, so margins may differ
        // by a pixel; it writes the same labels, the "×" in WinAnsi.
        for (const pdf of [
          renderToPDF({ ...options, width: 928, height: 600 }),
          renderToPDF(chart),
        ])
          expect(await labelsIn(pdf)).toEqual(texts);
      }
    },
    "draw static SVG and PDF as the live SVG and Canvas charts label log ticks",
  );
});
