// A map's regions on canvas. A map is panned, zoomed, and recolored far more
// often than its regions change: canvases keep the regions' paths from frame
// to frame, and move and scale them as they draw.

import type { Drawing, PolygonGeometry, PolygonShape } from "../scene/scene.ts";
import { paintPolygons, polygonsDrawing, shapePath } from "./polygons.ts";

type Paths = Map<PolygonShape, { open: boolean; path: Path2D }>;

/**
 * The paths each scene is drawn with, which go with it, and those of the
 * scene its canvas drew before, which it takes the regions both draw from.
 */
const drawn = new WeakMap<object, { paths: Paths; before: WeakRef<Paths> | undefined }>();

/** The paths each canvas drew last: gone with their scene, regions are traced again. */
const latest = new WeakMap<object, WeakRef<Paths>>();

export const regionsDrawing: Drawing<PolygonGeometry> = {
  ...polygonsDrawing,
  canvas(context, mark, { scene }) {
    let kept = drawn.get(scene);
    if (!kept) {
      kept = { paths: new Map(), before: latest.get(context) };
      drawn.set(scene, kept);
      latest.set(context, new WeakRef(kept.paths));
    }
    const { paths } = kept;
    const last = kept.before?.deref();
    paintPolygons(context, mark, (shape, open) => {
      let held = paths.get(shape) ?? last?.get(shape);
      if (held?.open !== open) held = { open, path: shapePath(shape, open) };
      paths.set(shape, held);
      return held.path;
    });
  },
};
