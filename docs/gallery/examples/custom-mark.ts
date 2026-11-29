import { type ChartConfig, custom, line, table, time } from "herceg";

// Two days of hourly wind: speed, and the direction it blows toward.
const HOUR = 3_600_000;
const start = Date.UTC(2026, 3, 14);
const hours = Array.from({ length: 48 }, (_, i) => start + i * HOUR);
const wind = table({
  time: time(hours),
  speed: hours.map(
    (_, i) => Math.round(10 * (6 + 4 * Math.sin(i / 7) + 1.5 * Math.sin(i * 1.3))) / 10,
  ),
  direction: hours.map((_, i) => Math.round(200 + 70 * Math.sin(i / 9))),
});

// An arrow at each reading, turned to the wind's direction (degrees from north).
const arrows = custom(wind, {
  x: "time",
  y: "speed",
  description: "An arrow per hour pointing where the wind blows.",
  draw({ table, series, x, y, line }) {
    const direction = table.numbers("direction");
    for (const s of series)
      for (let k = 0; k < s.length; k++) {
        const row = s.rowAt(k);
        const [px, py] = [x(s.x[row]!), y(s.y[row]!)];
        const turn = (direction[row]! * Math.PI) / 180;
        const [dx, dy] = [Math.sin(turn), -Math.cos(turn)];
        const [hx, hy] = [px + 9 * dx, py + 9 * dy];
        const style = { stroke: s.color, strokeWidth: 1.5 };
        line(px - 9 * dx, py - 9 * dy, hx, hy, style);
        // The head: two strokes back from the tip, one either side.
        for (const side of [1, -1])
          line(hx, hy, hx - 4 * dx + 3 * side * dy, hy - 4 * dy - 3 * side * dx, style);
      }
  },
});

export const options = {
  title: "Wind speed and direction",
  marks: [line(wind, { x: "time", y: "speed", strokeOpacity: 0.35 }), arrows],
  y: { title: "m/s", domain: [0, 12] },
} satisfies ChartConfig;
