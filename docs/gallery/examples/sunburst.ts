import { type ChartConfig, sunburst, table } from "herceg";

// Storage by team, project, and kind of data: a row per leaf.
const storage = table({
  team: [
    "Data",
    "Data",
    "Data",
    "Data",
    "Data",
    "Web",
    "Web",
    "Web",
    "Web",
    "Mobile",
    "Mobile",
    "Mobile",
    "Infra",
    "Infra",
  ],
  project: [
    "Lake",
    "Lake",
    "Lake",
    "Reports",
    "Reports",
    "Shop",
    "Shop",
    "Blog",
    "Blog",
    "iOS",
    "iOS",
    "Android",
    "Logs",
    "Backups",
  ],
  kind: [
    "Raw",
    "Curated",
    "Archive",
    "Tables",
    "Exports",
    "Images",
    "Assets",
    "Images",
    "Pages",
    "Builds",
    "Crash dumps",
    "Builds",
    "Logs",
    "Snapshots",
  ],
  terabytes: [42, 18, 30, 9, 6, 14, 5, 4, 1.5, 8, 3, 7, 22, 26],
});

export const options = {
  title: "Storage by team",
  marks: [sunburst(storage, { path: ["team", "project", "kind"], value: "terabytes" })],
} satisfies ChartConfig;
