import { type ChartConfig, line, table, time } from "herceg";
import { random } from "../data/random.ts";

// A sensor read 10 times a second for an hour and a half: 54,000 readings
// in each of two channels, 108,000 points.
const N = 54_000;
const { normal } = random(13);
const times = new Float64Array(N);
const inlet = new Float64Array(N);
const outlet = new Float64Array(N);
let drift = 0;
for (let i = 0; i < N; i++) {
  times[i] = Date.UTC(2026, 5, 1, 8) + i * 100;
  drift += normal(0, 0.02);
  inlet[i] = 40 + 6 * Math.sin(i / 4_000) + drift + normal(0, 0.6);
  outlet[i] = inlet[i]! - 8 - 2 * Math.sin(i / 2_500) + normal(0, 0.4) + (i % 9_000 < 120 ? 6 : 0);
}
const sensor = table({ time: time(times), inlet, outlet });

export const options = {
  title: "Coolant temperature, 108,000 readings",
  marks: [line(sensor, { x: "time", y: ["inlet", "outlet"] })],
  y: { title: "°C" },
} satisfies ChartConfig;
