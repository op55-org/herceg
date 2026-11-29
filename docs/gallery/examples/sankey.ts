import { type ChartConfig, sankey, table } from "herceg";

// Where a month's 10,000 sign-ups came from and where they went.
const journeys = table({
  from: [
    "Search",
    "Search",
    "Social",
    "Social",
    "Referral",
    "Referral",
    "Trial",
    "Trial",
    "Trial",
    "Free",
    "Free",
  ],
  to: [
    "Trial",
    "Free",
    "Trial",
    "Free",
    "Trial",
    "Free",
    "Paid",
    "Churned",
    "Free",
    "Paid",
    "Churned",
  ],
  people: [3100, 1900, 1400, 2200, 900, 500, 2300, 1500, 1600, 700, 5500],
});

export const options = {
  title: "Sign-ups to subscriptions",
  marks: [sankey(journeys, { source: "from", target: "to", value: "people" })],
} satisfies ChartConfig;
