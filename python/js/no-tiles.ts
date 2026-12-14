// The street-map tile layer of `herceg-static.js`, which draws without a
// page: static output omits street maps, and an embedded engine fetches
// nothing. No mounted chart asks for it there.

import type { Underlay } from "../../packages/herceg/src/scene/underlay.ts";

export class TileLayer implements Underlay {
  resume() {}
  frame() {}
  paint() {}
  group() {
    return undefined;
  }
  dispose() {}
}
