import { type ChartConfig, heatmap, table, time } from "herceg";
import { random } from "../data/random.ts";

// A year of daily commits: busier on weekdays, quiet over the holidays.
const DAY = 86_400_000;
const start = Date.UTC(2025, 0, 1);
const { uniform } = random(7);
const days = Array.from({ length: 365 }, (_, i) => start + i * DAY);
const commits = days.map((day, i) => {
  const weekday = new Date(day).getUTCDay();
  const weekend = weekday === 0 || weekday === 6;
  const holidays = i > 352 || i < 4 || (i > 210 && i < 224);
  const base = weekend ? 1.5 : 9 + 4 * Math.sin(i / 40);
  return Math.round((holidays ? 0.3 : 1) * base * (0.4 + 1.2 * uniform()));
});
const activity = table({ day: time(days), commits });

export const options = {
  title: "Commits in 2025",
  marks: [heatmap(activity, { date: "day", color: "commits" })],
} satisfies ChartConfig;
