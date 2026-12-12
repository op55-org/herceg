// What a change of view reports of a mounted chart's instances and panels
// (see `ViewReport`): the chart's reports of views (dom/chart.ts), and the
// current views a conditional write refused for a basis older than them
// reports (model/state-scopes.ts).

import type { PlaneViewChange } from "./item-views.ts";
import {
  type ChartModel,
  type DrawnPanel,
  type PanelViewport,
  SCALES,
  type ScaleView,
  type Viewport,
  type ViewReport,
} from "./model.ts";

/**
 * The instances `changed` (by `viewKey`) as they are now, or the `retired`
 * ones, and every panel still drawing one of them, with a `plane`'s change
 * made with them: by scale, then first panel, retired instances (drawn in
 * none) first; panels in reading order, maps' and networks' among the others.
 */
export function viewReport(
  model: ChartModel,
  changed: readonly string[],
  retired: readonly ScaleView[],
  plane: PlaneViewChange | undefined,
): Pick<ViewReport, "scales" | "views"> {
  const keys = model.allPanels().map(({ key }) => key);
  // Those of `yAxes` after x, y, and yRight, in its order; those it no longer has last.
  const order: string[] = [...SCALES, ...(model.config.yAxes ?? []).map(({ name }) => name)];
  const rank = ({ scale, panels: [first] }: ScaleView) => {
    const at = order.indexOf(scale);
    return (at < 0 ? order.length : at) * (keys.length + 1) + keys.indexOf(first!) + 1;
  };
  const views = model.views();
  const scales = [
    ...retired,
    ...changed.map((key) => ({ ...model.instance(key), view: views.get(key) ?? null })),
    ...(plane?.scales ?? []),
  ].sort((a, b) => rank(a) - rank(b));
  return {
    scales,
    views: [
      ...model
        .panels()
        .filter(({ key }) => scales.some((scale) => scale.panels.includes(key)))
        .map((drawn) => panelViewport(drawn, model.getViewport(drawn.key))),
      ...(plane?.views ?? []),
    ].sort((a, b) => keys.indexOf(a.panel) - keys.indexOf(b.panel)),
  };
}

function panelViewport(panel: DrawnPanel, view: Viewport): PanelViewport {
  const { key, x, y, yRight, drawsY, yAxes } = panel;
  const types = {
    x: x.type,
    ...(drawsY && { y: y.type }),
    ...(yRight && { yRight: yRight.type }),
    ...(yAxes && {
      yAxes: Object.fromEntries([...yAxes].map(([name, { scale }]) => [name, scale.type])),
    }),
  };
  return { panel: key, ...view, types };
}
