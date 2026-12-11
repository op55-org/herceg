// A subplot's interaction settings, as the chart, its input gate, its
// controller, and spec validation read them alike. Apart from bindings.ts,
// which only the controller needs, so charts load it with the controller.

import type { PanelInteractionSpec } from "../spec/spec.ts";
import type { InteractionConfig } from "./model.ts";

/**
 * A subplot's interaction settings: its own (`PanelSpec.interaction`) over
 * the chart's, one by one (its `bindings` replace the chart's list), but
 * its limits per scale.
 */
export function panelInteraction(
  chart: InteractionConfig | undefined,
  own: PanelInteractionSpec | undefined,
): InteractionConfig | undefined {
  if (!own) return chart;
  const limits = own.limits && { limits: { ...chart?.limits, ...own.limits } };
  return { ...chart, ...own, ...limits };
}
