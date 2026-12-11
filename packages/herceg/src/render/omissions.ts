// What a chart's options leave out, before anything draws: the report an
// export returns with `report: true`, without writing the export.

import type { ChartOptions } from "../dom/chart.ts";
import type { OmissionReport } from "../model/omissions.ts";
import { checkChart } from "../options/check.ts";
import { REFUSAL } from "../options/refuse.ts";
import { refuseSetting } from "../spec/export.ts";
import { reportOf } from "./export-scene.ts";
import { drawStatic } from "./static.ts";

/**
 * What the marks of `options` leave out, before a chart mounts or exports
 * (`OmissionReport`, revision 0): the report `renderToSVG(options, {
 * report: true })` returns at any size the chart can be drawn at, with the
 * state static export draws (`visibility`, `viewport`, `drillRoot`,
 * `rowSelection`). It builds the chart's scene as an export does, its
 * text estimated, once (twice with state options, as an export draws
 * them), and writes no output: it needs no page and no fonts. The scene is
 * laid out at the options' `width` and `height`, else 640 x 320 CSS
 * pixels, a spec's own: the size changes nothing counted, but a chart
 * refuses a size its subplots do not fit. `fonts`, a brush's `selection`,
 * and `omissionCaption` change nothing counted and are ignored, so the
 * options a chart mounts or exports with serve as they are, and so do a
 * loaded spec's (`loadSpec(spec).config`).
 */
export function omissions(options: ChartOptions): OmissionReport {
  checkChart("omissions", options, REFUSAL);
  const { width = 640, height = 320, fonts, selection, omissionCaption, ...config } = options;
  for (const [key, value] of [
    ["width", width],
    ["height", height],
  ] as const)
    if (typeof value !== "number" || !(value > 0) || !Number.isFinite(value))
      refuseSetting(
        "omissions",
        key,
        `expected the chart's size in CSS pixels; received ${JSON.stringify(value)}`,
      );
  const { model, release } = drawStatic(config, width, height, undefined);
  try {
    return reportOf(model);
  } finally {
    release();
  }
}
