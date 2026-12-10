import { type ChartConfig, table, waterfall } from "herceg";

// A year's operating income, from revenue through costs to the closing figure:
// gross profit is a subtotal, operating income the closing total.
const income = table({
  step: ["Revenue", "COGS", "Gross", "Marketing", "R&D", "G&A", "Other", "Operating"],
  amount: [4200, -1850, Number.NaN, -620, -540, -310, 85, Number.NaN],
  role: ["absolute", "relative", "total", "relative", "relative", "relative", "relative", "total"],
});

export const options = {
  title: "From revenue to operating income",
  marks: [
    waterfall(income, {
      x: "step",
      y: "amount",
      measure: "role",
      label: "$ thousands",
      labels: true,
    }),
  ],
  y: { title: "$ thousands" },
} satisfies ChartConfig;
