// Where the street map's code lands in application bundles: in a chunk of
// its own, loaded only by maps with a base, after their first frame, and
// importing no other chunk. Bundlers make that chunk for every application
// whose imports reach the geo family's loader, maps or not, and split code
// it shares with an application's chunks out of them: importing only types
// of the chart's modules (`TileKit`), it changes no other chunk.

import { expect, it } from "vitest";
import { bundle, holding, reached } from "../helpers/bundle.ts";

const TILES = ["/dom/tile-layer.ts", "/dom/tile-cache.ts", "/geo/tiles.ts"];

it.each(["herceg-line", "herceg-geo", "herceg-geo-tiles", "herceg-web"])(
  "keeps the street map of %s in one chunk importing no other, apart from its first chunks",
  async (entry) => {
    const { outputs, main, first } = await bundle({ entry });
    const [chunk, ...others] = holding(outputs, TILES[0]!);
    expect(others).toEqual([]);
    for (const module of TILES) expect(holding(outputs, module)).toEqual([chunk]);
    expect(outputs[chunk!]!.imports.filter(({ path }) => outputs[path])).toEqual([]);
    expect(first.has(chunk!)).toBe(false);
    // Charts without maps never load it.
    const loaded = reached(outputs, main, ["import-statement", "dynamic-import"]);
    expect(loaded.has(chunk!)).toBe(entry !== "herceg-line");
  },
);
