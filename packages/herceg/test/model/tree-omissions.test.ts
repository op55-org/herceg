import { describe, expect, it } from "vitest";
import { category } from "../../src/data/column.ts";
import { table } from "../../src/data/table.ts";
import { estimateText } from "../../src/layout/text.ts";
import { sunburst } from "../../src/marks/sunburst.ts";
import { treemap } from "../../src/marks/treemap.ts";
import { facet } from "../../src/model/facet.ts";
import { type ChartConfig, ChartModel } from "../../src/model/model.ts";
import { staticCompilers } from "../../src/render/compilers.ts";
import { renderToSVG } from "../../src/render/static.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";

checkOmissionParity();

const size = { width: 400, height: 300 };

function drawn(config: ChartConfig) {
  const model = new ChartModel({ locale: "en-US", ...config });
  model.setSize(size.width, size.height, 1);
  model.scene(estimateText);
  return model;
}

// One row of each: drawn, no value, a negative value, no top level, an infinite value.
const sales = table({
  region: category(["north", "north", "south", null, "south", "south"]),
  city: category(["a", "b", "c", "d", "e", "f"]),
  amount: [5, Number.NaN, -2, 4, Number.POSITIVE_INFINITY, 3],
});

const lost = [
  { reason: "missing-category", unit: "row", count: 1, field: "region" },
  { reason: "missing-value", unit: "row", count: 2, field: "amount" },
  { reason: "negative", unit: "row", count: 1, field: "amount" },
];

describe.each([
  ["treemap", treemap],
  ["sunburst", sunburst],
] as const)("%s nodes", (_, mark) => {
  it("count rows without the top level, without a value, or of a negative one", () => {
    const { reports } = renderToSVG(
      { ...size, marks: [mark(sales, { path: ["region", "city"], value: "amount" })] },
      { report: true },
    );
    expect(reports[0]!.marks).toEqual([{ mark: 0, omissions: lost }]);
  });

  it("count rows without an id", () => {
    const nodes = table({
      id: category(["root", "a", null]),
      parent: category([null, "root", "root"]),
      v: [0, 2, 3],
    });
    const model = drawn({ marks: [mark(nodes, { node: "id", parent: "parent", value: "v" })] });
    expect(model.omissions()[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 1, field: "id" },
    ]);
  });

  it("count the same drilled into a node, and nothing of a color group the legend hides", () => {
    const model = drawn({
      marks: [mark(sales, { path: ["region", "city"], value: "amount", id: "t" })],
      interaction: { zoom: true },
    });
    model.items!.setDrillRoot(["north"]);
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual(lost);
    model.hidden.add(JSON.stringify(["t", "south"]));
    model.scene(estimateText);
    expect(model.omissions()[0]!.omissions).toEqual([lost[0], { ...lost[1], count: 1 }]);
  });

  it("count as their chart keeps missing values, when another chart keeps others", () => {
    const rows = table({ g: category(["a", null]), v: [1, Number.NaN] });
    const shared = mark(rows, { path: ["g"], value: "v" });
    const chart = (keep: boolean) => {
      const model = new ChartModel(
        {
          locale: "en-US",
          marks: [shared],
          ...(keep && {
            fields: [{ match: "g", includeMissingCategory: true, missing: "(none)" }],
          }),
        },
        undefined,
        staticCompilers(),
      );
      model.setSize(size.width, size.height, 1);
      model.scene(estimateText);
      return model;
    };
    const noTop = { ...lost[0], field: "g" };
    const plain = chart(false);
    expect(plain.omissions()[0]!.omissions).toEqual([noTop]);
    const kept = chart(true);
    expect(kept.omissions()[0]!.omissions).toEqual([{ ...lost[1], count: 1, field: "v" }]);
    expect(plain.omissions()[0]!.omissions).toEqual([noTop]);
  });

  it("count a facet panel's rows, and those in no panel once", () => {
    const rows = table({
      region: category(["north", "south", "south"]),
      amount: [1, Number.NaN, 2],
      f: category(["p", "q", null]),
    });
    const model = drawn({
      marks: [mark(rows, { path: ["region"], value: "amount" })],
      facet: facet("f"),
    });
    expect(model.omissions()[0]!.omissions).toEqual([
      { reason: "missing-category", unit: "row", count: 1, field: "f" },
      { reason: "missing-value", unit: "row", count: 1, field: "amount" },
    ]);
  });
});
