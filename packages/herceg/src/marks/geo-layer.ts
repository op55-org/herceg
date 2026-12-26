import type { ChartConfig } from "../model/model.ts";
import { type GeoLayer, joinLayers } from "./geo.ts";
import type { LayoutFrame, LayoutMark, LayoutResult } from "./layout-mark.ts";
import type { MarkIdentity } from "./mark.ts";
import { TableLayoutMark } from "./table-layout.ts";

/** What maps' layers are made of: how each joins the chart's others, as one map. */
export abstract class GeoLayerMark<Spec extends MarkIdentity> extends TableLayoutMark<Spec> {
  readonly geo = true;
  readonly rowItems = true;

  join(
    marks: readonly LayoutMark[],
    config: ChartConfig,
    indices?: readonly number[],
    panel?: string,
  ): LayoutMark {
    return joinLayers(marks, config, indices, panel);
  }

  /** Charts draw maps' layers through `join`; drawn alone, a layer takes the default projection. */
  draw(this: this & GeoLayer, frame: LayoutFrame): LayoutResult {
    return joinLayers([this]).draw(frame);
  }
}
