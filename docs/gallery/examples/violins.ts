import { type ChartConfig, fromRows, violin } from "herceg";
import { random } from "../data/random.ts";

// Response times of two releases in four regions: 200 requests each, 1,600 in all.
const { normal } = random(3);
const regions = ["Europe", "Americas", "Asia", "Africa"];
const requests = fromRows(
  regions.flatMap((region, r) =>
    ["v1", "v2"].flatMap((version, v) =>
      Array.from({ length: 200 }, () => ({
        region,
        version,
        latency: Math.exp(normal(4.4 + 0.15 * r - 0.25 * v, 0.28)),
      })),
    ),
  ),
);

export const options = {
  title: "Response times by release",
  marks: [
    violin(requests, {
      x: "region",
      y: "latency",
      series: "version",
      split: true,
      inner: "quartiles",
    }),
  ],
  y: { title: "ms" },
} satisfies ChartConfig;
