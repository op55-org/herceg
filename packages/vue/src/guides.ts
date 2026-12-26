// Guide components, imported as `@herceg/vue/guides`. They render nothing:
// <Chart> reads them from its slot and adds them to its `guides`.

import { type LegendGuideOptions, legend } from "herceg";
import { builtFrom } from "./marks.ts";
import { partComponent } from "./parts.ts";

export type LegendProps = Omit<LegendGuideOptions, "type">;

/**
 * A legend. Inside a <Panel> or an <Inset>, the panel's own: its entries
 * are what the panel draws, and they hide and show its series there only.
 * In the chart's slot, the chart's, or with `panel`, that panel's.
 *
 * ```vue
 * <Panel id="latency">
 *   <Line :data="data" x="time" y="p99" color="region" />
 *   <Legend :place="{ inside: 'top-left' }" />
 * </Panel>
 * ```
 */
export const Legend: (props: LegendProps) => null = /* @__PURE__ */ partComponent(
  "Legend",
  (vnode, parts, placing) => {
    const guide = builtFrom(vnode.props, [], (options) =>
      legend((placing?.props(Legend, options) ?? options) as LegendProps),
    );
    parts.guides.push(guide);
  },
);
