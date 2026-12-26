import { bisect } from "../data/bisect.ts";
import type { LayoutResult } from "./layout-mark.ts";

/**
 * The items of each layer of a joined layout, which lists one layer's after
 * another: from `start` to `end`, found without visiting every item.
 */
export function* layerRuns(
  layout: LayoutResult,
): Generator<{ layer: number | undefined; start: number; end: number }> {
  for (let start = 0; start < layout.count; ) {
    const { layer } = layout.item(start);
    const rest = layout.count - start;
    const end = start + bisect(rest, (k) => layout.item(start + k).layer === layer);
    yield { layer, start, end };
    start = end;
  }
}
