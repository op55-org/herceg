import { bar, type ChartConfig, table } from "herceg";

const sales = table({
  region: ["North", "South", "East", "West", "Central"],
  "2024": [412, 318, 285, 377, 230],
  "2025": [468, 342, 351, 360, 274],
  "2026": [503, 371, 402, 389, 301],
});

export const options = {
  title: "Revenue by region",
  marks: [bar(sales, { x: "region", y: ["2024", "2025", "2026"] })],
  y: { title: "k$" },
} satisfies ChartConfig;
