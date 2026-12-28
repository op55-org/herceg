// What HTML output and notebook cells draw with: renders a chart spec with
// its buffers into an element, or where the spec is refused, says so in the
// chart's place, as a chart that cannot draw does. Marks and features beyond
// herceg/web's own come from the packs Python embeds for the spec, through
// `families`.

import { type Chart, createChart, showFailure } from "herceg";
import type { ChartSpec } from "herceg/spec";
import { type FamilyModules, loadSpecWithModules } from "../../packages/herceg/src/web/families.ts";

// The families' imports, which the build makes packs of (build.mjs).
export { FAMILIES } from "../../packages/herceg/src/web/families.ts";

export function render(
  element: HTMLElement,
  spec: ChartSpec,
  buffers: Uint8Array[],
  families: FamilyModules,
): Chart | undefined {
  try {
    return createChart(element, loadSpecWithModules(spec, buffers, families).config);
  } catch (error) {
    // The stack stays in the console; the page shows the message.
    console.error(error);
    const { width, height } = element.getBoundingClientRect();
    showFailure(
      element,
      error,
      false,
      { width: width || 640, height: height || 320 },
      spec.messages,
    );
    return undefined;
  }
}
