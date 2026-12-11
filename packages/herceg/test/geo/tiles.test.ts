import { describe, expect, it } from "vitest";
import { type TileSource, tileSource } from "../../src/geo/basemap.ts";
import { fill, type MapBase, planTiles, TILE_LIMIT, tileLevel } from "../../src/geo/tiles.ts";
import type { BasemapSpec } from "../../src/spec/spec.ts";

const TAU = 2 * Math.PI;
const source = (extra: Partial<BasemapSpec> = {}): TileSource =>
  tileSource({ tiles: "/t/{z}/{x}/{y}{r}.png", attribution: { text: "©" }, ...extra });
/** A map whose world is `world` CSS pixels wide, its plane's origin (the equator at the central meridian) at `at`. */
const base = (
  world: number,
  extra: Partial<Omit<MapBase, "k">> & { at?: readonly [number, number] } = {},
): MapBase => {
  const [x0, y0] = extra.at ?? [0, 0];
  return { source: source(), underlay: never, center: 0, x0, y0, ...extra, k: world / TAU };
};
/** Planning loads nothing. */
const never = () => {
  throw new Error("the planner loads no tiles");
};
const box = (x: number, y: number, width: number, height: number) => ({ x, y, width, height });
/** The tile of a plan drawn over pixel (px, py). */
const under = (plan: ReturnType<typeof planTiles>, px: number, py: number) =>
  plan.tiles.find(
    ({ rect }) =>
      rect.x <= px && px < rect.x + rect.width && rect.y <= py && py < rect.y + rect.height,
  );
/** Where longitude and latitude (degrees) are drawn on a map. */
const drawnAt = (map: MapBase, longitude: number, latitude: number) => {
  const lambda = (((longitude - map.center + 540) % 360) - 180) * (Math.PI / 180);
  const y = Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360));
  return [map.x0 + map.k * lambda, map.y0 - map.k * y] as const;
};

describe("tile levels", () => {
  it("are the level whose tiles show a pixel a device pixel, by tile size", () => {
    expect(tileLevel(base(256))).toBe(0);
    expect(tileLevel(base(512))).toBe(1);
    expect(tileLevel({ ...base(512), source: source({ tileSize: 512 }) })).toBe(0);
    // A fractional zoom rounds to the nearest level.
    expect(tileLevel(base(256 * 2 ** 1.4))).toBe(1);
    expect(tileLevel(base(256 * 2 ** 1.6))).toBe(2);
  });

  it("follow the screen's density, taking {r}'s high-density images from 1.5 device pixels a pixel", () => {
    const plain = { ...base(512), source: source({ tiles: "/t/{z}/{x}/{y}.png" }) };
    const retina = base(512);
    const at = (map: MapBase, pixelRatio: number) => {
      const plan = planTiles(map, [box(-10, -10, 20, 20)], { pixelRatio });
      return [plan.z, plan.density];
    };
    expect([1, 1.25, 2, 3].map((ratio) => at(plain, ratio))).toEqual([
      [1, ""],
      [1, ""],
      [2, ""],
      [3, ""],
    ]);
    expect([1, 1.25, 2, 3].map((ratio) => at(retina, ratio))).toEqual([
      [1, ""],
      [1, ""],
      [1, "@2x"],
      [2, "@2x"],
    ]);
    // A density that is not one counts as 1.
    expect(at(plain, Number.NaN)).toEqual([1, ""]);
    expect(at(plain, 0)).toEqual([1, ""]);
  });

  it("stay within the source's levels", () => {
    const capped = { ...base(256 * 2 ** 12), source: source({ maxZoom: 3 }) };
    expect(tileLevel(capped)).toBe(3);
    const floored = { ...base(256), source: source({ minZoom: 2 }) };
    expect(tileLevel(floored)).toBe(2);
    // Past the highest level, tiles are drawn larger.
    expect(planTiles(capped, [box(0, 0, 100, 100)]).side).toBe((2 ** 12 * 256) / 8);
  });
});

describe("tile plans", () => {
  it("place level 0's one tile over the whole world", () => {
    const plan = planTiles(base(256, { at: [300, 200] }), [box(0, 0, 600, 400)]);
    expect(plan).toMatchObject({ z: 0, density: "", side: 256, limited: false });
    expect(plan.tiles).toEqual([
      { z: 0, x: 0, y: 0, column: 0, url: "/t/0/0/0.png", rect: box(172, 72, 256, 256) },
      { z: 0, x: 0, y: 0, column: -1, url: "/t/0/0/0.png", rect: box(-84, 72, 256, 256) },
      { z: 0, x: 0, y: 0, column: 1, url: "/t/0/0/0.png", rect: box(428, 72, 256, 256) },
    ]);
  });

  it("meet at the prime meridian and the equator, and end at the Mercator limits", () => {
    const map = base(512, { at: [256, 256] });
    const plan = planTiles(map, [box(0, 0, 512, 512)]);
    expect(plan.z).toBe(1);
    const [x0, y0] = drawnAt(map, 0, 0);
    expect([x0, y0]).toEqual([256, 256]);
    expect(under(plan, x0, y0)).toMatchObject({ x: 1, y: 1 });
    expect(under(plan, x0 - 1, y0 - 1)).toMatchObject({ x: 0, y: 0 });
    // The first row starts at 85.05° north and the last ends at 85.05° south.
    const limit = (Math.atan(Math.sinh(Math.PI)) * 180) / Math.PI;
    expect(drawnAt(map, 0, limit)[1]).toBeCloseTo(0, 9);
    expect(drawnAt(map, 0, -limit)[1]).toBeCloseTo(512, 9);
    expect(plan.tiles.map(({ rect }) => rect.y).sort()).toEqual([0, 0, 256, 256]);
    // Beyond the world's rows, none: the plot's background shows.
    expect(planTiles(map, [box(0, -300, 512, 200)]).tiles).toEqual([]);
    expect(planTiles(map, [box(0, 600, 512, 200)]).tiles).toEqual([]);
  });

  it("repeat the world's columns beside it, west of the antimeridian too", () => {
    const map = base(512, { at: [256, 256] });
    const west = planTiles(map, [box(-256, 0, 256, 256)]);
    expect(west.tiles).toEqual([
      { z: 1, x: 1, y: 0, column: -1, url: "/t/1/1/0.png", rect: box(-256, 0, 256, 256) },
    ]);
    const far = planTiles(map, [box(-512 * 1000 - 256, 0, 10, 10)]);
    expect(far.tiles.map(({ x, column }) => [x, column])).toEqual([[1, -2001]]);
  });

  it("put the last column and the first side by side at a central meridian of 180°", () => {
    const map = base(512, { at: [256, 256], center: 180 });
    const plan = planTiles(map, [box(0, 0, 512, 256)]);
    const [x] = drawnAt(map, 180, 0);
    expect(x).toBe(256);
    expect(under(plan, x - 1, 10)).toMatchObject({ x: 1, column: 1 });
    expect(under(plan, x, 10)).toMatchObject({ x: 0, column: 2 });
    // At level 10, Fiji's 179.9° E and 179.9° W are in the last and first columns.
    const fine = base(256 * 1024, { center: 180 });
    const [east] = drawnAt(fine, 179.9, -17);
    const [west, y] = drawnAt(fine, -179.9, -17);
    const tiles = planTiles(fine, [box(east - 1, y - 1, west - east + 2, 2)]).tiles;
    expect(tiles.map(({ x }) => x).sort((a, b) => a - b)).toEqual([0, 1023]);
  });

  it("place Novi's shops in their cells at level 10", () => {
    const map = base(256 * 1024);
    for (const [longitude, latitude, cell] of [
      [15.9665, 45.8131, [557, 365]],
      [16.4378, 43.5076, [558, 374]],
    ] as const) {
      const [px, py] = drawnAt(map, longitude, latitude);
      const plan = planTiles(map, [box(px - 1, py - 1, 2, 2)]);
      expect(plan.z).toBe(10);
      expect(under(plan, px, py)).toMatchObject({ x: cell[0], y: cell[1], z: 10 });
    }
  });

  it("show only the tiles a view on their edges shows", () => {
    const map = base(1024, { at: [512, 512] });
    // Exactly the second column and row of level 2.
    const plan = planTiles(map, [box(256, 256, 256, 256)]);
    expect(plan.tiles.map(({ x, y }) => [x, y])).toEqual([[1, 1]]);
  });

  it("meet without seams at fractional scales and densities, their edges on device pixels", () => {
    // Each edge is worked out from its index, the same for the tiles on either side.
    const map = base(256 * 2 ** 3.3, { at: [100.37, 50.81] });
    for (const pixelRatio of [1, 1.25, 2, 3]) {
      const plan = planTiles(map, [box(0, 0, 900, 700)], { pixelRatio });
      const at = new Map(plan.tiles.map((tile) => [`${tile.column} ${tile.y}`, tile.rect]));
      for (const { column, y, rect } of plan.tiles) {
        const right = at.get(`${column + 1} ${y}`);
        if (right) expect(rect.x + rect.width).toBeCloseTo(right.x, 9);
        const below = at.get(`${column} ${y + 1}`);
        if (below) expect(rect.y + rect.height).toBeCloseTo(below.y, 9);
        expect(Math.abs(rect.x * pixelRatio - Math.round(rect.x * pixelRatio))).toBeLessThan(1e-9);
      }
    }
  });

  it("list each tile once over several rectangles, nearest their middle first", () => {
    const map = base(1024, { at: [512, 512] });
    const plan = planTiles(map, [box(0, 0, 600, 600), box(300, 300, 600, 600)]);
    const keys = plan.tiles.map(({ column, y }) => `${column} ${y}`);
    expect(new Set(keys).size).toBe(keys.length);
    // Level 2's columns and rows 0 to 3, but for the corners neither rectangle reaches.
    expect(keys.length).toBe(14);
    expect(keys.slice(0, 4).sort()).toEqual(["1 1", "1 2", "2 1", "2 2"]);
  });

  it("count each tile once against the limit, however many rectangles show it", () => {
    // Level 0's one tile, under two rectangles apart.
    const map = base(256, { at: [128, 128] });
    const plan = planTiles(map, [box(10, 10, 20, 20), box(100, 100, 20, 20)], { limit: 1 });
    expect(plan).toMatchObject({ z: 0, limited: false });
    expect(plan.tiles.map(({ x, y }) => [x, y])).toEqual([[0, 0]]);
  });

  it("cover rectangles with fractional edges on every side, as their edges are drawn", () => {
    // Tile edges at fractions of a pixel, put on device pixels one way or
    // the other: the tiles drawn reach every edge, and none lies outside.
    for (const offset of [0.3, 0.7])
      for (const pixelRatio of [1, 2]) {
        // Level 2: four rows, the world's edges `offset` from the page's.
        const map = base(1024, { at: [512 + offset, 512 + offset] });
        for (const [from, to] of [
          [256.2, 511.9],
          [256.8, 512.4],
          [100.1, 256.2],
          [100.1, 256.9],
        ] as const) {
          const rect = box(from, from, to - from, to - from);
          const plan = planTiles(map, [rect], { pixelRatio });
          for (const px of [from + 1e-6, to - 1e-6])
            for (const py of [from + 1e-6, to - 1e-6])
              expect(
                under(plan, px, py),
                `${offset} ${pixelRatio} ${from} ${px} ${py}`,
              ).toBeDefined();
          for (const { rect: tile } of plan.tiles) {
            expect(tile.x < to && tile.x + tile.width > from).toBe(true);
            expect(tile.y < to && tile.y + tile.height > from).toBe(true);
          }
        }
      }
  });

  it("place none of a level whose tiles are below a device pixel", () => {
    const map = base(256, { at: [128, 128] });
    expect(planTiles(map, [box(0, 0, 256, 256)], { z: 10 })).toMatchObject({
      tiles: [],
      limited: true,
    });
    // A source whose lowest level is finer than a pixel at this scale.
    const small = { ...base(8, { at: [4, 4] }), source: source({ minZoom: 4 }) };
    expect(planTiles(small, [box(0, 0, 8, 8)])).toMatchObject({ z: 4, tiles: [], limited: true });
  });

  it("choose subdomains by column and row, the same for every copy of the world", () => {
    const map = {
      ...base(512, { at: [256, 256] }),
      source: source({
        tiles: "https://{s}.t.example/{z}/{x}/{y}.png",
        subdomains: ["a", "b", "c"],
      }),
    };
    const plan = planTiles(map, [box(-512, 0, 1024, 512)]);
    for (const { x, y, url } of plan.tiles)
      expect(url).toBe(`https://${"abc"[(x + y) % 3]}.t.example/1/${x}/${y}.png`);
  });

  it("take the dark tiles under dark themes", () => {
    const map = { ...base(256), source: source({ darkTiles: "/dark/{z}/{x}/{y}.png" }) };
    const plan = planTiles(map, [box(-10, -10, 20, 20)], { dark: true, pixelRatio: 2 });
    expect(plan.template).toBe("/dark/{z}/{x}/{y}.png");
    // The dark template has no {r}: its tiles are of the ordinary density.
    expect([plan.density, plan.tiles[0]!.url]).toEqual(["", "/dark/1/0/0.png"]);
  });

  it("count repeated worlds as placements sharing images, before placing either", () => {
    const map = base(40, { at: [20, 20], source: source({ minZoom: 3, maxZoom: 3 }) });
    const cuts = [box(-15, 0, 60, 40), box(30, 0, 75, 40)];
    const plan = planTiles(map, cuts, { limit: 512, imageLimit: 64 });
    expect(plan.limited).toBe(false);
    expect(plan.tiles.length).toBe(192);
    expect(new Set(plan.tiles.map(({ url }) => url)).size).toBe(64);
    expect(planTiles(map, cuts, { limit: 512, imageLimit: 63 })).toMatchObject({
      tiles: [],
      limited: true,
    });
    expect(planTiles(map, cuts, { limit: 128, imageLimit: 64 })).toMatchObject({
      tiles: [],
      limited: true,
    });
    // A forced level needs 400 distinct two-pixel tiles: no placements
    // are made for a view over the image ceiling, even below 512 placements.
    const tiny = base(512, { source: source({ minZoom: 8, maxZoom: 8 }) });
    expect(planTiles(tiny, [box(0, 0, 40, 40)], { limit: 512, imageLimit: 128 })).toMatchObject({
      tiles: [],
      limited: true,
    });
  });

  it("take a level a caller chooses, placing none where it needs more than the limit", () => {
    const map = base(1024, { at: [512, 512] });
    expect(planTiles(map, [box(0, 0, 1024, 1024)], { z: 1 }).tiles).toHaveLength(4);
    // Rounded, within the source's levels.
    expect(planTiles(map, [box(0, 0, 10, 10)], { z: 40.2 }).z).toBe(22);
    expect(planTiles(map, [box(0, 0, 1024, 1024)], { z: 3, limit: 16 })).toMatchObject({
      z: 3,
      tiles: [],
      limited: true,
    });
  });

  it("step down a level at a time where a view needs more tiles than the limit", () => {
    const map = base(256 * 2 ** 6, { at: [0, 0] });
    // Level 6 needs 4 x 4 tiles, level 5 2 x 2.
    const plan = planTiles(map, [box(0, 0, 1000, 1000)], { limit: 10 });
    expect(plan.z).toBe(5);
    expect(plan.tiles).toHaveLength(4);
    expect(planTiles(map, [box(0, 0, 1000, 1000)]).z).toBe(6);
    expect(TILE_LIMIT).toBe(512);
  });

  it("refuse imprecise placements on either axis, with a visible world too", () => {
    const rect = box(47.8, 0.2, 100, 1);
    for (const pixelRatio of [1, 1.25, 2, 3])
      for (const sign of [-1, 1])
        for (const map of [
          base(13, { at: [sign * 1e17, 6.5] }),
          // The view lies inside the world's rows, unlike a small world
          // panned offscreen: row clamping cannot hide the precision loss.
          base(4e17, { at: [0, sign * 1e17] }),
        ])
          for (const z of [undefined, 0])
            expect(planTiles(map, [rect], { pixelRatio, z })).toMatchObject({
              tiles: [],
              limited: true,
            });
  });

  it("keep covering the view at large pans that retain device-pixel precision", () => {
    const rect = box(47.8, 0.2, 100, 1);
    for (const pixelRatio of [1, 1.25, 2, 3])
      for (const sign of [-1, 1])
        for (const map of [
          base(13, { at: [sign * 1e13, 6.5] }),
          base(4e13, { at: [0, sign * 1e13] }),
        ]) {
          const plan = planTiles(map, [rect], { pixelRatio });
          expect(plan.limited).toBe(false);
          for (const x of [rect.x, rect.x + rect.width - 1e-6])
            for (const y of [rect.y, rect.y + rect.height - 1e-6])
              expect(under(plan, x, y)).toBeDefined();
          for (const { rect: tile } of plan.tiles) {
            expect(tile.width * pixelRatio).toBeGreaterThanOrEqual(1);
            expect(tile.height * pixelRatio).toBeGreaterThanOrEqual(1);
          }
        }
  });

  it("do bounded work at extreme zooms and levels, placing none where tiles cannot show the view", () => {
    const work = (map: MapBase, rect = box(0, 0, 4000, 3000)) => {
      const started = performance.now();
      const plan = planTiles(map, [rect]);
      return { plan, ms: performance.now() - started };
    };
    // Zoomed past the highest level: one tile, enlarged.
    const near = work(base(1e15));
    expect(near.plan).toMatchObject({ z: 22, limited: false });
    expect(near.plan.tiles.length).toBeLessThanOrEqual(1);
    // A world of a millionth of a pixel at level 0 repeats past any limit.
    const far = work(base(1e-6));
    expect(far.plan).toMatchObject({ z: 0, tiles: [], limited: true });
    // A world view whose source starts at level 22 would need trillions.
    const deep = work({ ...base(512), source: source({ minZoom: 22 }) });
    expect(deep.plan).toMatchObject({ z: 22, tiles: [], limited: true });
    // A view panned past what doubles count exactly, or of no size.
    expect(work(base(512, { at: [1e300, 0] })).plan).toMatchObject({ tiles: [], limited: true });
    expect(work(base(Number.POSITIVE_INFINITY)).plan).toMatchObject({ tiles: [], limited: true });
    expect(work(base(Number.NaN)).plan).toMatchObject({ tiles: [], limited: true });
    expect(work(base(0)).plan).toMatchObject({ tiles: [], limited: true });
    for (const { ms } of [near, far, deep]) expect(ms).toBeLessThan(50);
    // Panned so far that doubles cannot place a tile's edges, either way.
    for (const x0 of [-1e17, 1e17]) {
      const panned = { ...base(13), x0, y0: 6.5 };
      expect(planTiles(panned, [box(47.8, 0, 100, 1)]), String(x0)).toMatchObject({
        tiles: [],
        limited: true,
      });
    }
    for (const y0 of [-1e17, 1e17])
      expect(planTiles({ ...base(13), y0 }, [box(47.8, 0, 100, 1)]).tiles).toEqual([]);
    // An empty rectangle shows nothing.
    expect(planTiles(base(512), [box(0, 0, 0, 100)])).toMatchObject({ tiles: [], limited: false });
  });
});

it("fills templates' placeholders, every occurrence", () => {
  expect(fill("https://{s}.t.example/{z}/{x}/{y}{r}.png?z={z}", 3, 5, 6, "b", "@2x")).toBe(
    "https://b.t.example/3/5/6@2x.png?z=3",
  );
  expect(fill("/t/{z}/{x}/{y}{r}.png", 0, 0, 0, "", "")).toBe("/t/0/0/0.png");
});
