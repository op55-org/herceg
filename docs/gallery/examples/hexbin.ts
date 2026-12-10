import { type ChartConfig, fromRows, hexbin } from "herceg";
import { random } from "../data/random.ts";

// 20,000 taxi rides: distance in kilometers and the fare paid.
const { normal, uniform } = random(11);
const rides = fromRows(
  Array.from({ length: 20_000 }, () => {
    // Gamma-shaped distances: most rides a few kilometers, some much longer.
    const km = Math.min(30, 0.5 - 3 * Math.log((1 - uniform()) * (1 - uniform())));
    return { km, fare: 3.5 + 1.9 * km + normal(0, 1 + 0.15 * km) };
  }),
);

export const options = {
  title: "Taxi fares by distance",
  marks: [hexbin(rides, { x: "km", y: "fare", bins: 36 })],
  x: { title: "kilometers" },
  y: { title: "fare" },
} satisfies ChartConfig;
