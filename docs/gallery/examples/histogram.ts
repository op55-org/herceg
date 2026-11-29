import { type ChartConfig, fromRows, histogram } from "herceg";
import { random } from "../data/random.ts";

// 2,000 flight delays in minutes from two airports.
const { normal } = random(5);
const flights = fromRows([
  ...Array.from({ length: 1_000 }, () => ({ airport: "North", delay: normal(12, 9) })),
  ...Array.from({ length: 1_000 }, () => ({ airport: "South", delay: normal(28, 14) })),
]);

export const options = {
  title: "Departure delays",
  marks: [histogram(flights, { x: "delay", series: "airport", bins: { step: 4 } })],
  x: { title: "minutes late" },
  y: { title: "flights" },
} satisfies ChartConfig;
