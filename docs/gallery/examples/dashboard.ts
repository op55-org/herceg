import {
  bar,
  type ChartConfig,
  derive,
  fromRows,
  gauge,
  line,
  pie,
  rule,
  sum,
  table,
} from "herceg";
import { columns, panel, panels, rows } from "herceg/layout";
import { random } from "../data/random.ts";

// A week of hourly traffic in three regions: 504 rows.
const HOUR = 3_600_000;
const start = Date.UTC(2026, 4, 4);
const { normal } = random(21);
const regions = [
  { region: "Europe", scale: 1, shift: 0 },
  { region: "Americas", scale: 0.8, shift: 6 },
  { region: "Asia", scale: 0.6, shift: -8 },
];
const deployedAt = start + 100 * HOUR;
const hourly = regions.flatMap(({ region, scale, shift }) =>
  Array.from({ length: 168 }, (_, i) => {
    const daily = 0.55 + 0.45 * Math.sin(((i + shift - 9) / 24) * 2 * Math.PI);
    const afterDeploy = start + i * HOUR >= deployedAt ? 0.4 : 1;
    return {
      time: start + i * HOUR,
      region,
      requests: Math.round(scale * (800 + 1_400 * daily + normal(0, 60))),
      errors: Math.max(0, Math.round(scale * afterDeploy * (8 + 12 * daily + normal(0, 3)))),
    };
  }),
);
const traffic = fromRows(hourly, { types: { time: "time" } });
const daily = derive(traffic)
  .bin("time", { bins: { step: 24 * HOUR }, as: "day" })
  .aggregate({ by: ["day", "region"], ops: { errors: sum("errors") } })
  .table();
const requests = hourly.reduce((total, row) => total + row.requests, 0);
const errors = hourly.reduce((total, row) => total + row.errors, 0);
const availability = table({ percent: [100 * (1 - errors / requests)] });

export const options = {
  title: "Service traffic",
  panels: panels(
    columns(
      [2, 1],
      [
        rows(
          [3, 2],
          [
            panel({ id: "requests", title: "Requests per hour" }),
            panel({ id: "errors", title: "Errors per day" }),
          ],
        ),
        rows(
          [1, 1],
          [
            panel({ id: "share", title: "Requests by region" }),
            panel({ id: "availability", title: "Availability" }),
          ],
        ),
      ],
    ),
  ),
  marks: [
    line(traffic, { panel: "requests", x: "time", y: "requests", series: "region" }),
    rule({ panel: "requests", x: deployedAt, label: "deploy" }),
    bar(daily, { panel: "errors", x: "day", y: "errors", series: "region" }),
    pie(traffic, { panel: "share", category: "region", value: "requests", innerRadius: 0.55 }),
    gauge(availability, {
      panel: "availability",
      value: "percent",
      label: "of requests served",
      min: 98,
      max: 100,
      format: { style: "unit", unit: "percent", maximumFractionDigits: 2 },
    }),
  ],
} satisfies ChartConfig;
