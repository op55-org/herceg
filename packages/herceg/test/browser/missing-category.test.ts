import "./interactive.ts";
import { expect, it, onTestFinished } from "vitest";
import { table } from "../../src/data/table.ts";
import { createChart } from "../../src/dom/chart.ts";
import { bar } from "../../src/marks/bar.ts";
import { facet } from "../../src/model/facet.ts";
import { checkOmissionParity } from "../helpers/omission-parity.ts";

checkOmissionParity();

it("renders and addresses the literal [null] facet beside the missing facet", async () => {
  const host = document.createElement("div");
  host.style.cssText = "width:600px;height:400px";
  document.body.append(host);
  const chart = createChart(host, {
    animation: false,
    renderer: "svg",
    fields: [{ match: "g", includeMissingCategory: true, missing: "[null]" }],
    facet: facet("g"),
    marks: [bar(table({ x: ["A", "B"], g: ["[null]", null], v: [1, 2] }), { x: "x", y: "v" })],
  });
  onTestFinished(() => {
    chart.destroy();
    host.remove();
  });
  for (let loading = chart.loading; loading; loading = chart.loading) await loading;
  const keys = chart.getPanels().map(({ key }) => key);
  expect(keys).toEqual(['["[null]"]', "[null]"]);
  for (const [i, panel] of keys.entries()) {
    const x = chart.toPixel(i, { axis: "x", panel })!;
    const y = chart.toPixel((i + 1) / 2, { axis: "y", panel })!;
    const found = chart.inspect(x, y)!;
    expect(found.panel).toBe(panel);
    expect(found.points[0]!.row).toBe(i);
  }
  expect(chart.getOmissions()!.marks).toEqual([{ mark: 0, omissions: [] }]);
});
