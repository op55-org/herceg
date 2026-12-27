// Marks' `description`: what the chart's description says of a mark in
// place of its own sentences, or nothing (`false`).
import { describe, expect, it } from "vitest";
import marks from "../../../../test/contracts/marks.json";
import { heatmap, hexbin, histogram, line, rule, table } from "../../src/index.ts";
import { estimateText } from "../../src/layout/text.ts";
import { graph } from "../../src/marks/graph.ts";
import { radar } from "../../src/marks/radar.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { describeChart } from "../../src/model/describe.ts";
import { facet } from "../../src/model/facet.ts";
import { build as contractChart, markOf } from "../contracts/matrix.ts";
import { building } from "../helpers/build.ts";

const build = building(600, 400);

describe("a mark's description", () => {
  // What the chart says besides: its color legends, what it left out, and a 3D box's axes.
  const others = /Color shows [^.]*?(?:\.\d+[^.]*?)*\.(?: |$)|Not drawn: [^.]*\.|Axes: .*?°\. ?/g;

  it.each(Object.keys(marks.rows))("replaces or leaves out what is said of a %s", (row) => {
    const said = (options: object) =>
      describeChart(contractChart({ marks: [markOf(row, options)] }).model)
        .replace(others, "")
        .trim();
    expect(said({})).not.toBe("");
    expect(said({ description: "Own words." })).toBe("Own words.");
    expect(said({ description: false })).toBe("");
  });

  it.each(["geopoint", "point3d"])("stays that of a %s's layers, hidden or shown", (row) => {
    const said = (options: object[], hide?: string) => {
      const { model } = contractChart({
        marks: options.map((o, i) => markOf(row, { id: `${i}`, ...o })),
      });
      if (hide) model.hidden.add(JSON.stringify({ mark: hide }));
      model.scene(estimateText);
      return describeChart(model).replace(others, "").trim();
    };
    const [own, second, none] = ["Own words.", "Second.", false].map((description) => ({
      description,
    }));
    expect(said([own!, second!], "0")).toBe("Own words. Second.");
    expect(said([own!], "0")).toBe("Own words.");
    expect(said([none!], "0")).toBe("");
    expect(said([none!, {}], "1")).toBe("");
    expect(said([{}], "0")).toBe("Hidden.");
  });

  it("is said once of a map facets split, after its other layers' panels", () => {
    const layers = [markOf("geopoint", { description: "Own words." }), markOf("geopoint")];
    const said = (marks: typeof layers) =>
      describeChart(contractChart({ marks, facet: { field: "group" } }).model);
    expect(said(layers.slice(0, 1))).toBe("Panels by group: N, S. Own words.");
    expect(said(layers)).toBe(
      "Panels by group: N, S. N: 3 points on the map. S: 3 points on the map. Own words.",
    );
  });

  it("counts the other marks' series alone, and is said once where facets split the mark", () => {
    const data = table({ x: [0, 1, 0, 1], y: [1, 2, 3, 4], group: ["N", "N", "S", "S"] });
    const { model } = build({
      marks: [
        line(data, { x: "x", y: "y", strokeWidth: 6, description: false }),
        line(data, { x: "x", y: "y" }),
        rule(data, { y: "y", description: "Levels seen before." }),
      ],
      facet: facet("group"),
    });
    expect(describeChart(model)).toBe(
      "Line chart with 1 series. Panels by group: N, S. y: 4 points, from 1 to 4, last 4. Levels seen before.",
    );
  });
});

describe("a mark's summary", () => {
  // C's sum is B's and 1, which doubles round to B's; each is of two rows, and D's of one.
  const big = 2 ** 53;
  const rows = {
    from: ["A", "A", "A", "A", "A"],
    to: ["B", "B", "C", "C", "D"],
    x: [1, 1, 9, 9, 14],
    v: [big, 0, big, 1, 1],
  };
  const more = { from: ["A"], to: ["C"], x: [9], v: [4] };
  type Rows = ReturnType<typeof table<typeof rows>>;
  const ends = { source: "from", target: "to", value: "v" } as const;
  const bins = { step: 5, start: 0 };

  it.each([
    ["graph", (data: Rows) => graph(data, ends), "Strongest link: A — C"],
    ["sankey", (data: Rows) => sankey(data, ends), "; the largest flow is A → C"],
    ["histogram", (data: Rows) => histogram(data, { x: "x", weight: "v", bins }), "; the fullest"],
    ["hexbin", (data: Rows) => hexbin(data, { x: "x", y: "x", bins: 2 }), "; the fullest"],
    [
      "radar",
      (data: Rows) => radar(data, { category: "to", value: "v", reduce: "sum" }),
      " Highest: C",
    ],
    [
      "heatmap",
      (data: Rows) => heatmap(data, { x: "x", y: "from", color: "v", reduce: "sum" }),
      "996 at 9, A",
      "992 at",
    ],
  ] as const)(
    "of a %s names the largest only where no other is as large",
    (_, mark, said, tied = said.split(":")[0]) => {
      const data = table(rows);
      const describe = () => describeChart(build({ marks: [mark(data)] }).model);
      expect(describe()).not.toContain(tied);
      data.append(more);
      expect(describe()).toContain(said);
    },
  );
});
