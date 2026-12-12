// How exports outside the core (herceg/pdf, herceg/image, renderToSVG)
// draw a mounted chart's current state: through a method keyed by a
// symbol, so that the chart handle has no method of theirs and the core
// carries none of their code.

import type { Fonts } from "../fonts/registry.ts";
import type { MeasureText } from "../layout/text.ts";
import type { ChartModel } from "../model/model.ts";
import type { OmissionReport } from "../model/omissions.ts";
import type { ChartCheck } from "../options/refuse.ts";
import type { Scene } from "../scene/scene.ts";
import { ChartError } from "../spec/errors.ts";

export const EXPORT_SCENE: unique symbol = Symbol("herceg.exportScene");
export const EXPORT_FONTS: unique symbol = Symbol("herceg.exportFonts");

/** A mounted chart, as exports read it. */
export interface ExportsScene {
  /**
   * Draws what is pending, as `toSVG` does, and calls `use` with a scene of
   * the chart's current state (size, zoom, hidden series), its model, what
   * it measures text with, and the revision drawn, for exports that draw
   * the scene again (with titles). They read its page with
   * `readPage(chart.root, ...)`. What the chart took before it loaded
   * the full check of options is checked first, with `check` where the
   * export gives it (exports import it).
   */
  [EXPORT_SCENE]<T>(
    use: (scene: Scene, model: ChartModel, measure: MeasureText, revision: number) => T,
    check?: ChartCheck,
  ): T;
  /** The fonts the chart measures its text with, which an export draws it in. */
  readonly [EXPORT_FONTS]: Fonts | undefined;
}

/** What an export with `report: true` gives: its output, and what each chart's marks left out, in page order. */
export interface ReportedOutput<T> {
  readonly output: T;
  readonly reports: readonly OmissionReport[];
}

/**
 * What `model`'s last scene left out, drawn at `revision` (0 for static
 * options), as an export of it reports: with what it drew none of (its
 * street map), and the value axes it was too narrow for.
 */
export function reportOf(model: ChartModel, revision = 0): OmissionReport {
  const layers = model.omittedLayers();
  const axes = model.omittedAxes();
  return {
    revision,
    marks: model.omissions(),
    ...(layers.length > 0 && { omittedLayers: layers }),
    ...(axes.length > 0 && { omittedAxes: axes }),
  };
}

/**
 * Refuses a `report` setting of export `where` that is not true or false,
 * or with `items` (SVG export's), "items".
 */
export function checkReport(
  where: string,
  settings: { readonly report?: unknown },
  items = false,
): void {
  const { report } = settings;
  if (report === "items" && !items)
    throw new ChartError({
      code: "unsupported",
      path: "report",
      message: `${where} report: "items" lists what an SVG export drew; export with renderToSVG for items, or report: true for omissions`,
    });
  if (report !== undefined && typeof report !== "boolean" && report !== "items")
    throw new ChartError({
      code: "invalid-option",
      path: "report",
      message: `${where} report: is ${items ? 'true, false, or "items"' : "true or false"}; received ${JSON.stringify(report)}`,
    });
}
