import { area, type ChartConfig, table, time } from "herceg";

// A day of an 8-core machine's CPU time by state, every 5 minutes: 288 rows.
const FIVE_MINUTES = 300_000;
const start = Date.UTC(2026, 2, 2);
const minutes = Array.from({ length: 288 }, (_, i) => start + i * FIVE_MINUTES);
const busy = minutes.map((_, i) => 0.5 + 0.35 * Math.sin(((i - 96) / 288) * 2 * Math.PI));
const cpu = table({
  time: time(minutes),
  user: busy.map((b, i) => Math.round(100 * 8 * (0.62 * b + 0.04 * Math.sin(i / 5))) / 100),
  system: busy.map((b, i) => Math.round(100 * 8 * (0.22 * b + 0.02 * Math.sin(i / 3))) / 100),
  iowait: busy.map(
    (_, i) => Math.round(100 * 8 * (0.05 + 0.04 * Math.max(0, Math.sin(i / 11)))) / 100,
  ),
});

export const options = {
  title: "CPU time by state",
  marks: [area(cpu, { x: "time", y: ["user", "system", "iowait"], stack: true })],
  y: { title: "cores" },
} satisfies ChartConfig;
