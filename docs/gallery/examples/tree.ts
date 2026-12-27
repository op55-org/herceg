import { type ChartConfig, table, tree } from "herceg";

// A year's household spending, a row per kind of expense; some have no finer kind.
const rows: [string, string, string | null, number][] = [
  ["Housing", "Rent", null, 14_400],
  ["Housing", "Utilities", "Electricity", 960],
  ["Housing", "Utilities", "Heating", 1_240],
  ["Housing", "Utilities", "Internet", 420],
  ["Food", "Groceries", null, 5_800],
  ["Food", "Eating out", "Restaurants", 1_900],
  ["Food", "Eating out", "Coffee", 540],
  ["Transport", "Train pass", null, 1_680],
  ["Transport", "Car", "Fuel", 890],
  ["Transport", "Car", "Insurance", 610],
  ["Transport", "Car", "Repairs", 350],
  ["Leisure", "Holidays", null, 2_600],
  ["Leisure", "Sport", null, 480],
  ["Leisure", "Books and music", null, 330],
];
const spending = table({
  category: rows.map(([category]) => category),
  group: rows.map(([, group]) => group),
  kind: rows.map(([, , kind]) => kind),
  euros: rows.map(([, , , euros]) => euros),
});

export const options = {
  title: "Spending in a year",
  legend: false,
  marks: [tree(spending, { path: ["category", "group", "kind"], value: "euros" })],
} satisfies ChartConfig;
