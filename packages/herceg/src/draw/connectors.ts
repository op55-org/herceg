// Lines joining a waterfall's bodies, written as finely as the bodies are,
// so that lines across gaps thinner than a tenth of a pixel still join them.

import type { Drawing, SegmentGeometry, SvgElement } from "../scene/scene.ts";
import { markupOf, type PathSink } from "./markup.ts";
import { pathOf, thinDecimals } from "./rect.ts";
import { segmentDrawing } from "./segments.ts";

/** Adds segments to `sink`, a subpath each. */
export function traceSegments(sink: PathSink, { coords, count }: SegmentGeometry): void {
  for (let i = 0; i < count * 4; i += 4) {
    sink.moveTo(coords[i]!, coords[i + 1]!);
    sink.lineTo(coords[i + 2]!, coords[i + 3]!);
  }
}

function connectorElements(mark: SegmentGeometry): SvgElement[] {
  const path = pathOf(thinDecimals(mark));
  traceSegments(path, mark);
  const attributes = {
    d: path.d,
    fill: "none",
    stroke: mark.stroke,
    "stroke-width": String(mark.strokeWidth),
  };
  return [{ tag: "path", attributes }];
}

export const connectorDrawing: Drawing<SegmentGeometry> = {
  ...segmentDrawing,
  elements: connectorElements,
  svg: (mark) => markupOf(connectorElements(mark)),
};
