import { type ChartConfig, line, region, rule, table, time } from "herceg";

// 90 days of request latency, with an incident from day 40 to day 46.
const DAY = 86_400_000;
const start = Date.UTC(2026, 0, 1);
const incident = { from: start + 40 * DAY, to: start + 46 * DAY };
const days = Array.from({ length: 90 }, (_, i) => start + i * DAY);
const during = (i: number) => (i >= 40 && i <= 46 ? Math.sin(((i - 40) / 6) * Math.PI) : 0);
const p50 = days.map((_, i) =>
  Math.round(120 + 20 * Math.sin(i / 6) + 8 * Math.sin(i * 1.7) + 60 * during(i)),
);
const p99 = p50.map((value, i) => Math.round(value * 1.6 + 25 * Math.sin(i / 3) + 150 * during(i)));
const latency = table({ time: time(days), p50, p99 });

export const options = {
  title: "Request latency",
  marks: [
    region({
      x1: incident.from,
      x2: incident.to,
      label: { text: "Incident", place: { side: "bottom" } },
    }),
    line(latency, { x: "time", y: ["p50", "p99"] }),
    rule({ y: 300, label: "SLO" }),
  ],
  y: { title: "ms" },
} satisfies ChartConfig;
