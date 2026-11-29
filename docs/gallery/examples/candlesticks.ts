import { bar, type ChartConfig, candlestick, fromRows, panels, timeBreaks } from "herceg";
import { panel, rows } from "herceg/layout";
import { random } from "../data/random.ts";

// 90 trading days of a stock: a random walk on weekdays only.
const DAY = 86_400_000;
const { normal, uniform } = random(11);
const days: number[] = [];
for (let day = Date.UTC(2026, 0, 5); days.length < 90; day += DAY) {
  const weekday = new Date(day).getUTCDay();
  if (weekday !== 0 && weekday !== 6) days.push(day);
}
let close = 182;
const stock = fromRows(
  days.map((day) => {
    const open = close + normal(0, 0.8);
    close = open + normal(0.15, 2.2);
    const high = Math.max(open, close) + 1.5 * uniform();
    const low = Math.min(open, close) - 1.5 * uniform();
    const volume = Math.round(20 + 12 * uniform() + 4 * Math.abs(close - open));
    return { day, open, high, low, close, volume };
  }),
  { types: { day: "time" } },
);

export const options = {
  title: "Daily prices and volume",
  marks: [
    candlestick(stock, {
      x: "day",
      open: "open",
      high: "high",
      low: "low",
      close: "close",
      panel: "price",
    }),
    bar(stock, { x: "day", y: "volume", panel: "volume" }),
  ],
  panels: panels(
    [
      { id: "price", x: { show: false }, y: { title: "$" } },
      { id: "volume", y: { title: "M shares" } },
    ],
    rows([3, 1], [panel("price"), panel("volume")], { gap: 24 }),
  ),
  x: { breaks: timeBreaks([{ weekdays: ["sat", "sun"] }]) },
  legend: false,
} satisfies ChartConfig;
