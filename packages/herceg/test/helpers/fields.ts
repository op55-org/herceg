import { table } from "../../src/data/table.ts";

/** A height field on an n by n grid over [-2, 2], rows in grid order. */
export function field(n: number, height: (x: number, y: number) => number) {
  const along = (i: number) => (i / (n - 1)) * 4 - 2;
  const x = Float64Array.from({ length: n * n }, (_, k) => along(k % n));
  const y = Float64Array.from({ length: n * n }, (_, k) => along(Math.floor(k / n)));
  return table({ x, y, z: x.map((at, k) => height(at, y[k]!)) });
}

/** Heights of hills and valleys on a slope. */
export const hills = (x: number, y: number) => Math.sin(x * 1.3) * Math.cos(y) + 0.3 * x;
