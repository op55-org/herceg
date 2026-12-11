/// <reference types="node" />
// The test tile service: XYZ tiles of cells whose colors say where they are
// (tile-colors.ts), as PNGs, at `/tiles/<kind>/<z>/<x>/<y>[@2x].png`. Kinds:
// `light` and `dark` tiles, `missing` (404), and `broken` (an image that
// does not decode). `?delay=<ms>` answers late. The browser tests' server
// (vitest.config.ts) and the style policy's (test/style-policy) serve it.

import { crc32, deflateSync } from "node:zlib";
import { cellColor } from "./tile-colors.ts";

export interface TileResponse {
  status: number;
  type: string;
  body: Uint8Array;
  /** Milliseconds to wait before answering. */
  delay: number;
}

const made = new Map<string, Uint8Array>();

/** The answer to a request for `url` under the tile service's path; none where it is another path. */
export function tileResponse(url: URL): TileResponse | undefined {
  const found = /^\/tiles\/(light|dark|missing|broken)\/(\d+)\/(-?\d+)\/(-?\d+)(@2x)?\.png$/.exec(
    url.pathname,
  );
  if (!found) return undefined;
  const [, kind, z, x, y, dense] = found;
  const delay = Number(url.searchParams.get("delay") ?? 0);
  if (kind === "missing")
    return { status: 404, type: "text/plain", body: new TextEncoder().encode("no tile"), delay };
  if (kind === "broken")
    return { status: 200, type: "image/png", body: new TextEncoder().encode("not a png"), delay };
  const key = url.pathname;
  let body = made.get(key);
  if (!body) {
    body = tile(Number(z), Number(x), Number(y), kind === "dark", !!dense);
    made.set(key, body);
  }
  return { status: 200, type: "image/png", body, delay };
}

/** A tile's PNG: 8 by 8 cells, 256 pixels across, or 512 at @2x. */
function tile(z: number, x: number, y: number, dark: boolean, dense: boolean): Uint8Array {
  const size = dense ? 512 : 256;
  const cell = size / 8;
  const rows = Buffer.alloc((size * 3 + 1) * size);
  for (let py = 0; py < size; py++) {
    const start = py * (size * 3 + 1);
    rows[start] = 0;
    for (let px = 0; px < size; px++) {
      const [r, g, b] = cellColor(
        z,
        x * 8 + Math.floor(px / cell),
        y * 8 + Math.floor(py / cell),
        dark,
        dense,
      );
      rows.set([r, g, b], start + 1 + px * 3);
    }
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

function chunk(type: string, data: Buffer): Buffer {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const typed = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const check = Buffer.alloc(4);
  check.writeUInt32BE(crc32(typed));
  return Buffer.concat([length, typed, check]);
}
