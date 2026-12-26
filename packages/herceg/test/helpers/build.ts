// Charts without a page: their model, and the scene its first frame draws.

import { estimateText } from "../../src/layout/text.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import type { Scene } from "../../src/scene/scene.ts";

/**
 * What builds a file's charts, `width` by `height` pixels unless a chart is
 * given its own size; with `compiled`, as charts are once the code their
 * styles, scales, and guides need has loaded.
 */
export function building(width = 600, height = 300, { compiled = false } = {}) {
  return (config: ChartConfig, w = width, h = height): { model: ChartModel; scene: Scene } => {
    const model = new ChartModel(
      { locale: "en-US", timeZone: "UTC", ...config },
      undefined,
      compiled ? staticCompilers() : undefined,
    );
    model.setSize(w, h, 1);
    return { model, scene: model.scene(estimateText) };
  };
}
