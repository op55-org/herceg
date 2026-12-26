// Charts mounted for a test, and what they draw.

import "./interactive.ts";
import { afterEach } from "vitest";
import { type Chart, type ChartOptions, createChart } from "../../src/dom/chart.ts";
import { EXPORT_SCENE, type ExportsScene } from "../../src/render/export-scene.ts";
import type { Scene } from "../../src/scene/scene.ts";

/** Waits for all a chart loads. */
export async function loaded(chart: Chart): Promise<void> {
  for (let loading = chart.loading; loading; loading = chart.loading) await loading;
}

/**
 * What mounts charts for a file's tests: each in a host of its own at the
 * page's corner, `width` by `height` pixels, drawn once what it loads has
 * loaded, and taken down after the test.
 */
export function mounting(width = 600, height = 300) {
  const charts = new Set<Chart>();
  afterEach(() => {
    for (const chart of charts) {
      const host = chart.root.parentElement;
      chart.destroy();
      host?.remove();
    }
    charts.clear();
  });
  return async (options: ChartOptions, w = width, h = height): Promise<Chart> => {
    const host = document.createElement("div");
    host.style.cssText = `position:fixed;left:0;top:0;width:${w}px;height:${h}px`;
    document.body.append(host);
    const chart = createChart(host, options);
    charts.add(chart);
    await loaded(chart);
    chart.render();
    return chart;
  };
}

/** The scene a chart shows. */
export const sceneOf = (chart: Chart): Scene =>
  (chart as unknown as ExportsScene)[EXPORT_SCENE]((scene) => scene);
