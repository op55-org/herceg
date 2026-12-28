import { expect, it } from "vitest";
import { quantile, quantileWithin } from "../../src/data/quantile.ts";
import { seeded } from "../helpers/random.ts";

it("find quantiles without sorting, whatever order values come in", () => {
  const next = seeded(4);
  const orders: ((i: number, n: number) => number)[] = [
    () => next(),
    () => Math.floor(next() * 3),
    (i, n) => Math.min(i, n - i),
    (i) => -i,
    () => [Infinity, -Infinity, 1][Math.floor(next() * 3)]!,
    () => (next() - 0.5) * Number.MAX_VALUE * 2,
  ];
  for (const order of orders)
    for (const n of [0, 1, 2, 3, 10, 501])
      for (const p of [0.25, 0.5, 0.75]) {
        // Values around the range stay out of it.
        const values = Float64Array.from({ length: n }, (_, i) => order(i, n));
        const held = Float64Array.from([-5, ...values, 5]);
        expect(quantileWithin(held, 1, n + 1, p)).toBe(quantile(values.sort(), p));
        expect([held[0], held[n + 1]]).toEqual([-5, 5]);
      }
});

it("sort what is left where the pivots keep being bad", () => {
  // Every pivot of a median is the least value left, undone from the last partition to the first.
  const n = 4096;
  const values = Float64Array.from({ length: n }, (_, i) => i);
  const pivots: number[] = [];
  for (let i = 0, place = 0.5; i < n / 2; i++, place = (place + 0.618033988749895) % 1)
    pivots.push(i + Math.floor(place * (n - i)));
  for (let i = n / 2 - 1; i >= 0; i--)
    [values[i], values[pivots[i]!]] = [values[pivots[i]!]!, values[i]!];
  let reads = 0;
  const counted = new Proxy(values, {
    get(of, key) {
      if (key === "subarray") return of.subarray.bind(of);
      reads++;
      return Reflect.get(of, key, of);
    },
  });
  expect(quantileWithin(counted, 0, n, 0.5)).toBe(n / 2 - 0.5);
  expect(reads).toBeLessThan(40 * n);
});
