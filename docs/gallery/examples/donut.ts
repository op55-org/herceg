import { type ChartConfig, pie, table } from "herceg";

const visits = table({
  browser: ["Chrome", "Safari", "Edge", "Firefox", "Samsung", "Other"],
  share: [64.7, 18.6, 5.3, 2.7, 2.3, 6.4],
});

export const options = {
  title: "Visits by browser",
  marks: [pie(visits, { category: "browser", value: "share", innerRadius: 0.6 })],
} satisfies ChartConfig;
