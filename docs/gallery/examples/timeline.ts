import { type ChartConfig, col, segment, table, time } from "herceg";

const at = (hour: number) => Date.UTC(2026, 5, 12, 0, hour * 60);
// Each shift: who, where, from and to (hours of the day), and whether it is still open.
const rows: [string, string, number, number, 0 | 1][] = [
  ["Amara", "Kitchen", 6, 12, 0],
  ["Amara", "Counter", 10.5, 15, 0],
  ["Bruno", "Counter", 7, 14.5, 0],
  ["Chen", "Deliveries", 6.5, 10, 0],
  ["Chen", "Deliveries", 10, 13, 0],
  ["Chen", "Counter", 14, 18, 1],
  ["Dalia", "Kitchen", 11, 17, 0],
  ["Dalia", "Deliveries", 15.5, 18, 1],
  ["Elio", "Kitchen", 8, 11.5, 0],
  ["Elio", "Counter", 12.5, 16, 0],
];
const shifts = table({
  person: rows.map((row) => row[0]),
  station: rows.map((row) => row[1]),
  start: time(rows.map((row) => at(row[2]))),
  end: time(rows.map((row) => at(row[3]))),
  open: rows.map((row) => row[4]),
});

const thickness = { band: 0.85, max: 24 };

export const options = {
  title: "Shifts, Friday 12 June",
  marks: [
    segment(shifts, {
      x: ["start", "end"],
      y: "person",
      color: "station",
      pack: true,
      width: thickness,
      caps: {
        to: {
          condition: {
            when: col("open").eq(1),
            then: { arrow: { length: 12, width: thickness } },
          },
        },
      },
    }),
  ],
} satisfies ChartConfig;
