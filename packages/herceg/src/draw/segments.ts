import type { Drawing, SegmentGeometry } from "../scene/scene.ts";
import { segmentDrawingOf } from "./leaders.ts";
import { markupOf, n } from "./markup.ts";

/** All segments of a series as one path. */
export const segmentDrawing: Drawing<SegmentGeometry> = /* @__PURE__ */ segmentDrawingOf(
  markupOf,
  n,
);
