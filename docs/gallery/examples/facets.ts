import { type ChartConfig, facet, fromRows, line, rule } from "herceg";

// Mean temperature by month in six cities, on one shared y scale.
const cities = [
  { city: "Reykjavík", mean: 5, swing: 6 },
  { city: "London", mean: 11.5, swing: 7 },
  { city: "Belgrade", mean: 12.5, swing: 12 },
  { city: "Cairo", mean: 22.5, swing: 7.5 },
  { city: "Singapore", mean: 27.5, swing: 0.8 },
  { city: "Sydney", mean: 18, swing: -5 },
];
const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const climate = fromRows(
  cities.flatMap(({ city, mean, swing }) =>
    months.map((month, m) => ({
      city,
      month,
      temperature: Math.round(10 * (mean - swing * Math.cos(((m + 0.5) / 12) * 2 * Math.PI))) / 10,
    })),
  ),
);

export const options = {
  title: "Monthly mean temperature",
  marks: [rule({ y: 0 }), line(climate, { x: "month", y: "temperature", markers: true })],
  facet: facet("city", { columns: 3 }),
  y: { title: "°C" },
} satisfies ChartConfig;
