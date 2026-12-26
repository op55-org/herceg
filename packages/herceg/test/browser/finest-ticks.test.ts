// A floor for automatic ticks (`ticks.finest`) in a browser: the mounted
// chart's axis ticks where static SVG measuring with the page's fonts does.
import "./interactive.ts";
import { describe, expect } from "vitest";
import { time } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import type { ChartOptions } from "../../src/dom/chart.ts";
import { measurer } from "../../src/dom/measurers.ts";
import { line } from "../../src/marks/line.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { contractTest } from "../helpers/contracts.ts";
import { mounting } from "./mounted.ts";

const mount = mounting();

/** The x axis' labels of an SVG and where they stand: the texts centered under their ticks. */
const xAxis = (svg: string) =>
  [
    ...svg.matchAll(
      /<text x="([^"]*)"[^>]*text-anchor="middle" dominant-baseline="hanging">([^<]*)</g,
    ),
  ].map((m) => [m[1], m[2]]);

describe("finest ticks", () => {
  contractTest(
    "ticks.finest.export",
    async () => {
      const at = Array.from({ length: 35 }, (_, i) => Date.UTC(2025, i, 1));
      for (const width of [900, 320]) {
        const options: ChartOptions = {
          animation: false,
          locale: "en-US",
          timeZone: "UTC",
          x: { ticks: { finest: "month" } },
          marks: [line(table({ at: time(at), v: at.map((_, i) => i % 7) }), { x: "at", y: "v" })],
        };
        const chart = await mount(options, width, 300);
        const live = xAxis(chart.toSVG());
        expect(live.length).toBeGreaterThan(1);
        const measureText = measurer(document);
        expect(xAxis(renderToSVG({ ...options, width, height: 300 }, { measureText }))).toEqual(
          live,
        );
      }
    },
    "tick a mounted axis no finer than months, as static SVG does with the page's fonts",
  );
});
