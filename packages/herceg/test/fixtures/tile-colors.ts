// The colors of the test tile service's tiles (tile-server.ts), and what a
// pixel of one says of where it is. Each tile is 8 by 8 cells of one color:
// red counts columns of cells and green rows, over two tiles (16 cells,
// steps of 16), so a tile drawn one over, or a cell off, reads wrong; blue
// says the zoom level (modulo 4), and whether the tile is dark or @2x.
// Steps leave 7 levels on each side for smoothing and color management.

/** A tile's cell color: `column` and `row` are the cell's over the whole world. */
export function cellColor(
  z: number,
  column: number,
  row: number,
  dark: boolean,
  dense: boolean,
): [number, number, number] {
  return [
    (column % 16) * 16 + 8,
    (row % 16) * 16 + 8,
    (dark ? 128 : 0) + (dense ? 64 : 0) + (z % 4) * 16 + 8,
  ];
}

/** What a pixel of a tile says: its cell (modulo 16), level (modulo 4), and kind; none for other colors. */
export interface TilePixel {
  column: number;
  row: number;
  z: number;
  dark: boolean;
  dense: boolean;
}

export function readTilePixel([r, g, b]: readonly number[]): TilePixel | undefined {
  const off = (value: number) => {
    const from = (((value - 8) % 16) + 16) % 16;
    return Math.min(from, 16 - from);
  };
  if (off(r!) > 6 || off(g!) > 6 || off(b!) > 6) return undefined;
  const step = (value: number) => Math.round((value - 8) / 16);
  const blue = step(b!);
  return {
    column: step(r!),
    row: step(g!),
    z: blue % 4,
    dark: blue >= 8,
    dense: blue % 8 >= 4,
  };
}

/**
 * Where `longitude` and `latitude` are in cells of tiles of level `z`, as
 * Web Mercator places them, worked out apart from the planner: a column
 * and row from the world's top left, with fractions.
 */
export function cellAt(longitude: number, latitude: number, z: number): { x: number; y: number } {
  const across = 2 ** z * 8;
  const sine = Math.sin((latitude * Math.PI) / 180);
  return {
    x: ((longitude + 180) / 360) * across,
    y: (0.5 - Math.log((1 + sine) / (1 - sine)) / (4 * Math.PI)) * across,
  };
}
