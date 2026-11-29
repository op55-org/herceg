import { type ChartConfig, fromRows, point } from "herceg";
import { random } from "../data/random.ts";

// 3,000 points in three clusters.
const { normal } = random(42);
const clusters = [
  { name: "A", x: 2, y: 3, sx: 0.9, sy: 0.6 },
  { name: "B", x: 5, y: 6, sx: 0.7, sy: 1.1 },
  { name: "C", x: 7.5, y: 2.5, sx: 1.2, sy: 0.8 },
];
const samples = fromRows(
  clusters.flatMap((c) =>
    Array.from({ length: 1_000 }, () => ({
      cluster: c.name,
      x: normal(c.x, c.sx),
      y: normal(c.y, c.sy),
    })),
  ),
);

export const options = {
  title: "3,000 samples in three clusters",
  marks: [point(samples, { x: "x", y: "y", series: "cluster", radius: 2 })],
} satisfies ChartConfig;
