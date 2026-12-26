import { expect, it } from "vitest";
import { bundle, holding, sharedWith } from "../helpers/bundle.ts";

/** What follows heatmaps' changes, loaded on their first change. */
const FOLLOWING = [
  "/marks/heatmap-patch.ts",
  "/marks/heatmap-image-patch.ts",
  "/marks/cell-counts.ts",
  "/data/changes.ts",
];

it.each(["herceg-heatmap", "herceg-lineage", "herceg-line"])(
  "leaves what follows heatmaps' changes out of the %s entry's first chunks",
  async (entry) => {
    const { outputs, first, has } = await bundle({ entry });
    for (const module of FOLLOWING) expect(has(module), module).toBe(false);
    // It is in a chunk of its own, loaded on the first change.
    const [chunk, ...others] = holding(outputs, FOLLOWING[0]!);
    expect(others).toEqual([]);
    // Importing no first chunk: what it shared with them would be split out
    // of the chunk holding it into one more, though pages without heatmaps
    // never load it.
    expect(sharedWith(outputs, chunk!, first)).toEqual([]);
  },
);
