// What the tooltips of networks and Sankey diagrams write of links
// (`tooltip`) and of nodes, which sum them (`nodeTooltip`).
import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { graph } from "../../src/marks/graph.ts";
import { sankey } from "../../src/marks/sankey.ts";
import { tooltipWriters } from "../../src/marks/tooltip-writers.ts";
import { facet } from "../../src/model/facet.ts";
import type { ChartConfig, ChartModel, ItemInspection } from "../../src/model/model.ts";
import { loadSpec } from "../../src/spec/load.ts";
import { building } from "../helpers/build.ts";

const build = building(600, 400, { compiled: true });

/** The model of a chart that has loaded what writes tooltips. */
function made(config: ChartConfig): ChartModel {
  const { model } = build(config);
  model.writers = tooltipWriters;
  model.scene(estimateText);
  return model;
}
/** What a chart's tooltip writes of the item `key` names: its heading, then its row and fields. */
function written(model: ChartModel, ...key: unknown[]): string {
  const [point] = (model.inspectItem(JSON.stringify([0, ...key])) as ItemInspection).points;
  const runs = (list: readonly { text: string }[] | undefined) =>
    list?.map(({ text }) => text).join("");
  return [
    runs(point!.heading),
    runs(point!.content) ?? `${point!.label}: ${point!.text}`,
    ...(point!.fields ?? []).map(({ label, text }) => `${label} ${text}`),
  ]
    .filter((line) => line !== undefined)
    .join(" | ");
}

// Bo writes back to Ana once, Ana to Bo twice. Both tables have a "since".
const messages = () =>
  table({
    from: ["Ana", "Ana", "Bo", "Cy"],
    to: ["Bo", "Bo", "Ana", "Ana"],
    n: [3, 4, 5, 1],
    since: ["Mon", "Tue", "Wed", "Thu"],
  });
// Bo is named twice; Cy only by a link.
const people = () => table({ name: ["Ana", "Bo", "Bo"], since: ["2019", "2020", "2021"] });
const ends = { source: "from", target: "to" } as const;

describe("networks' tooltips", () => {
  it("write links from their table and nodes from theirs", () => {
    const nodes = people();
    const model = made({
      fields: { from: { mappings: [{ value: "Cy", text: "Cyrus" }] } },
      marks: [
        graph(messages(), {
          ...ends,
          directed: true,
          value: "n",
          tooltip: {
            fields: ["since"],
            content: [{ field: "from" }, " to ", { field: "to" }, ": ", { field: "since" }],
          },
          nodes,
          node: "name",
          nodeTooltip: { fields: ["since"], heading: [{ field: "name" }, " ", { field: "since" }] },
        }),
      ],
    });
    // Two rows have ends, and no one row's fields.
    expect(written(model, "Ana", "Bo")).toBe("Ana to Bo: –");
    expect(written(model, "Cy", "Ana")).toBe("Cyrus to Ana: Thu | since Thu");
    expect(written(model, "Ana")).toBe("Ana 2019 | Ana: 3 links, n 6 in, 7 out | since 2019");
    expect(written(model, "Bo")).toBe("Bo – | Bo: 2 links, n 7 in, 5 out");
    expect(written(model, "Cy")).toBe("Cy – | Cyrus: 1 link, n 1 out");
  });

  it("name a link with rows both ways as its first row does", () => {
    const rows = table({ from: ["Bo", "Ana"], to: ["Ana", "Bo"] });
    const content = [{ field: "from" }, " and ", { field: "to" }, ": ", { value: true }] as const;
    const model = made({ marks: [graph(rows, { ...ends, tooltip: { content } })] });
    expect(written(model, "Ana", "Bo")).toBe("Bo and Ana: 2 rows");
    // Nodes never read `tooltip`.
    expect(written(model, "Ana")).toBe("Ana: 1 link");
  });

  // One link out to Bo, one back, and one in from Cy.
  it.each([
    [{ value: "n" }, "3 6.0 7 13"],
    [{}, "3 2.0 1 3"],
  ] as const)("sum what comes in and goes out: %o", (value, expected) => {
    const nodeTooltip = {
      content: [
        { measure: "links" },
        " ",
        { measure: "in", format: { number: ".1f" } },
        " ",
        { measure: "out" },
        " ",
        { measure: "total" },
      ],
    } as const;
    const model = made({
      marks: [graph(messages(), { ...ends, directed: true, ...value, nodeTooltip })],
    });
    expect(written(model, "Ana")).toBe(expected);
  });

  it("sum a facet panel's links alone, and say which sum overflows", () => {
    const rows = table({
      from: ["a", "b", "a", "a"],
      to: ["c", "c", "b", "c"],
      n: [1e308, 1e308, 1, 2],
      day: ["Mon", "Mon", "Mon", "Tue"],
    });
    const nodeTooltip = { content: [{ measure: "in" }, "/", { measure: "total" }] } as const;
    const mark = graph(rows, { ...ends, value: "n", directed: true, nodeTooltip });
    const model = made({ marks: [mark] });
    expect(written(model, "c")).toBe("too large to total/too large to total");
    expect(model.inspectItem('[0,"c"]')!.points[0]!.text).toBe("2 links, n too large to total in");
    const split = made({ marks: [mark], facet: facet("day") });
    const tuesday = split.inspectItem('[0,"c"]', "Tue");
    expect(tuesday!.points[0]!.text).toBe("1 link, n 2 in");
  });

  it("refuse what their nodes do not have", () => {
    const refused = (options: object) => () => graph(messages(), { ...ends, ...options } as never);
    expect(refused({ nodeTooltip: { fields: ["since"] } })).toThrow(
      "graph nodeTooltip.fields[0]: names a column of the nodes table; give nodes",
    );
    expect(refused({ nodeTooltip: { content: ["x", { field: "since" }] } })).toThrow(
      "graph nodeTooltip.content[1].field: names a column of the nodes table; give nodes",
    );
    expect(refused({ nodeTooltip: { heading: [{ measure: "in" }] } })).toThrow(
      'graph nodeTooltip.heading[0].measure: "in" needs links with a direction; give directed: true, or "total"',
    );
    expect(refused({ nodeTooltip: { content: [{ measure: "median" }] } })).toThrow(
      'graph nodeTooltip.content[0].measure: expected "links" or "total"; received "median"',
    );
    expect(refused({ nodes: people(), node: "name", nodeTooltip: { fields: ["from"] } })).toThrow(
      'graph nodeTooltip.fields[0]: no field "from"',
    );
    expect(refused({ tooltip: { fields: ["name"] } })).toThrow(
      'graph tooltip.fields[0]: no field "name"',
    );
    for (const max of [0, 1.5, 2001])
      expect(refused({ labels: { max } })).toThrow(
        `graph labels.max: expected a whole number from 1 to 2,000; received ${max}`,
      );
    // A spec's formats are checked over the table each tooltip reads.
    const spec = (mark: object) => () =>
      loadSpec(
        {
          data: {
            m: { columns: { from: ["a"], to: ["b"], n: [1] } },
            p: { columns: { name: ["a"], n: ["x"] } },
          },
          marks: [
            {
              type: "graph",
              data: "m",
              source: "from",
              target: "to",
              nodes: "p",
              node: "name",
              ...mark,
            },
          ],
        } as never,
        [],
      );
    const fields = [{ field: "n", format: { number: ".1f" } }];
    expect(spec({ tooltip: { fields } })).not.toThrow();
    expect(spec({ nodeTooltip: { fields } })).toThrow("graph nodeTooltip.fields[0].format");
  });
});

describe("Sankey diagrams' tooltips", () => {
  const flows = () =>
    table({
      from: category(["Coal", "Coal", "Power", null]),
      to: category(["Power", "Power", "Homes", "Homes"]),
      twh: [80, 20, 60, 5],
    });
  const options = {
    ...ends,
    value: "twh",
    tooltip: { content: [{ field: "from" }, " feeds ", { field: "to" }], fields: ["twh"] },
  } as const;

  it("write flows with `tooltip`, and nodes with `nodeTooltip`", () => {
    const fields = {
      from: { includeMissingCategory: true, missing: { text: "Unknown" } },
    } as const;
    const plain = made({ fields, marks: [sankey(flows(), options)] });
    expect(written(plain, "Coal", "Power")).toBe("Coal feeds Power");
    expect(written(plain, { missing: "from" }, "Homes")).toBe("Unknown feeds Homes | twh 5");
    // A node of one row reads none of its flow's fields.
    expect(written(plain, { missing: "from" })).toBe("Unknown: 5 out");
    const nodeTooltip = {
      content: [{ series: true }, " ", { measure: "in" }, " > ", { measure: "out" }],
    } as const;
    const model = made({ marks: [sankey(flows(), { ...options, nodeTooltip })] });
    expect(written(model, "Power")).toBe("Power 100 > 60");
    expect(written(model, "Coal", "Power")).toBe("Coal feeds Power");
    // A node's sum can pass the largest number, though its flows' do not.
    const huge = table({ from: ["a", "a"], to: ["b", "c"], twh: [1e308, 1e308] });
    const over = made({ marks: [sankey(huge, { ...ends, value: "twh", nodeTooltip })] });
    expect(written(over, "a")).toBe("a 0 > too large to total");
    expect(over.inspectItem('[0,"a"]')!.points[0]!.text).toBe("too large to total out");
    expect(() =>
      sankey(flows(), { ...options, nodeTooltip: { content: [{ field: "from" }] } as never }),
    ).toThrow("sankey nodeTooltip.content[0].field: nodes are names, not rows; give");
  });
});
