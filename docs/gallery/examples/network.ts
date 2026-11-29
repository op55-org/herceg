import { type ChartConfig, fromRows, graph } from "herceg";
import { random } from "../data/random.ts";

// Messages between 60 people in four teams: mostly within a team.
const { uniform } = random(9);
const teams = ["Platform", "Product", "Design", "Sales"];
const people = Array.from({ length: 60 }, (_, i) => ({
  name: `P${i + 1}`,
  team: teams[i % 4]!,
  followers: Math.round(10 + 190 * uniform() ** 2),
}));
const links: { from: string; to: string; count: number }[] = [];
for (let a = 0; a < people.length; a++)
  for (let b = a + 1; b < people.length; b++) {
    // Everyone writes to the next person in their team, and some others.
    const chance = b === a + 4 ? 1 : people[a]!.team === people[b]!.team ? 0.15 : 0.012;
    if (uniform() < chance)
      links.push({
        from: people[a]!.name,
        to: people[b]!.name,
        count: Math.round(1 + 9 * uniform()),
      });
  }

export const options = {
  title: "Messages between teams",
  marks: [
    graph(fromRows(links), {
      source: "from",
      target: "to",
      value: "count",
      nodes: fromRows(people),
      node: "name",
      color: "team",
      size: "followers",
    }),
  ],
} satisfies ChartConfig;
